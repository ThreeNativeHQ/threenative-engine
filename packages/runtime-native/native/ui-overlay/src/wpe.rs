//! The Linux page in WPE WebKit, whose pictures stay on the graphics card.
//!
//! WebKitGTK's offscreen window hands over each picture in shared memory: the whole surface is read back
//! from the graphics card, converted and compared for every change of a HUD, and on a battle scene that
//! took half of the game's frames. WPE hands the picture over as a DMA-BUF with a fence, and the renderer
//! copies it on the graphics card.
//!
//! The library is loaded at run time: a system without it keeps the WebKitGTK page. Its symbols have the
//! names of WebKitGTK's, so it is loaded with a scope of its own, and only one of the two is ever started.

use crate::offscreen::{self, Command, Shared, WholePictures};
use gtk::glib::translate::ToGlibPtr;
use gtk::glib::{self, ffi as g, gobject_ffi as gobject, ToVariant};
use gtk::prelude::{GtkSettingsExt, ObjectExt};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::ffi::{c_char, c_double, c_int, c_uint, c_void, CStr, CString};
use std::os::fd::{FromRawFd, OwnedFd};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Ptr = *mut c_void;

const AR24: u32 = 0x3432_5241;
/// What the game's device and screen are, told before the page starts: the picture layouts that the device imports,
/// best first and none when it imports no picture, the refresh rate in mHz, and the card's PCI vendor and device.
static SCREEN_FACTS: Mutex<(Vec<u64>, u32, (u32, u32))> = Mutex::new((Vec::new(), 60_000, (0, 0)));

pub fn set_screen(layouts: Vec<u64>, refresh_mhz: u32, card: (u32, u32)) {
    *SCREEN_FACTS
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = (layouts, refresh_mhz, card);
}

fn screen_facts() -> (Vec<u64>, u32, (u32, u32)) {
    SCREEN_FACTS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

/// A graphics card that a page can draw on.
#[derive(Default)]
struct Card {
    node: String,
    driver: String,
    id: (u32, u32),
}

/// The node of the card that the game draws on. Two equal cards do not say which.
fn node_of(card: (u32, u32), cards: &[Card]) -> Option<&str> {
    let mut found = cards.iter().filter(|known| known.id == card);
    let node = found.next()?.node.as_str();
    found.next().is_none().then_some(node)
}

fn cards() -> Vec<Card> {
    let nodes = std::fs::read_dir("/dev/dri")
        .into_iter()
        .flatten()
        .flatten();
    nodes
        .filter_map(|node| node.file_name().into_string().ok())
        .filter(|name| name.starts_with("renderD"))
        .map(|name| {
            let driver = std::fs::read_link(format!("/sys/class/drm/{name}/device/driver"));
            let driver = driver
                .ok()
                .and_then(|path| Some(path.file_name()?.to_str()?.to_owned()));
            let id = |field| {
                let text = std::fs::read_to_string(format!("/sys/class/drm/{name}/device/{field}"));
                let text = text.unwrap_or_default();
                u32::from_str_radix(text.trim().trim_start_matches("0x"), 16).unwrap_or(0)
            };
            Card {
                id: (id("vendor"), id("device")),
                driver: driver.unwrap_or_default(),
                node: format!("/dev/dri/{name}"),
            }
        })
        .collect()
}

/// Why the page is not WPE's, or `None` when it is to be. It is where the graphics device imports its pictures: through
/// memory it has no advantage over the WebKitGTK page, and with the NVIDIA driver nothing can read them there. The page
/// draws on the game's card. Where that one is not known WebKit takes the first it finds, and the game may refuse the
/// pictures. `TN_UI_WPE=1` tries that, and without the NVIDIA driver it takes the pictures through memory.
fn refusal(
    flag: Option<&str>,
    layouts: &[u64],
    card: (u32, u32),
    cards: &[Card],
) -> Option<&'static str> {
    match flag {
        Some("0") => Some("TN_UI_WPE=0"),
        Some("1") if cards.iter().all(|card| card.driver != "nvidia") => None,
        _ if layouts.is_empty() => Some("the graphics device imports no pictures"),
        Some("1") => None,
        _ if cards.len() > 1 && node_of(card, cards).is_none() && cards.iter().any(|card| card.driver == "nvidia") => {
            Some("this PC has two graphics cards, one of them with the NVIDIA driver, and the game's is not known")
        }
        _ => None,
    }
}

extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> Ptr;
    fn dlsym(library: Ptr, name: *const c_char) -> Ptr;
    fn dlerror() -> *const c_char;
}
const RTLD_NOW: c_int = 2;
const RTLD_DEEPBIND: c_int = 8;

/// A program that links libc's `environ` has a copy of its own, and a library with its own scope sees the
/// first one, which stays null: WebKit reads it at its start. It gets a snapshot, because `setenv` may free
/// the list it would otherwise share.
unsafe fn share_environment(library: Ptr) {
    let seen = dlsym(library, c"environ".as_ptr()).cast::<*mut *mut c_char>();
    if seen.is_null() || !(*seen).is_null() {
        return;
    }
    let mut list: Vec<*mut c_char> = std::env::vars_os()
        .filter_map(|(name, value)| {
            let mut entry = name.into_encoded_bytes();
            entry.push(b'=');
            entry.extend(value.into_encoded_bytes());
            CString::new(entry).ok().map(CString::into_raw)
        })
        .collect();
    list.push(null_mut());
    *seen = Box::leak(list.into_boxed_slice()).as_mut_ptr();
}

macro_rules! api {
    ($($name:ident: fn($($arg:ty),*) $(-> $ret:ty)?;)*) => {
        #[allow(non_snake_case)]
        struct Api { $($name: unsafe extern "C" fn($($arg),*) $(-> $ret)?,)* }
        impl Api {
            /// The copy that `carried` names, in the game's own folder, or else the system's.
            fn load(carried: &Path) -> Result<Self, String> {
                // SAFETY: the signatures are those of the headers of WPE WebKit 2.54, API version 2.0.
                unsafe {
                    let mut library = null_mut();
                    if carried.is_file() {
                        let name = CString::new(carried.as_os_str().as_encoded_bytes()).map_err(|error| error.to_string())?;
                        library = dlopen(name.as_ptr(), RTLD_NOW | RTLD_DEEPBIND);
                        if library.is_null() {
                            eprintln!("Warning: TN_UI_WPE_CARRIED: the package's WPE WebKit does not load: {}", std::ffi::CStr::from_ptr(dlerror()).to_string_lossy());
                        }
                    }
                    if library.is_null() {
                        library = dlopen(c"libWPEWebKit-2.0.so.1".as_ptr(), RTLD_NOW | RTLD_DEEPBIND);
                    }
                    if library.is_null() {
                        let why = dlerror();
                        let why = if why.is_null() { "it does not load".into() } else { std::ffi::CStr::from_ptr(why).to_string_lossy() };
                        return Err(format!("WPE WebKit is not here ({why})"));
                    }
                    share_environment(library);
                    Ok(Self { $($name: {
                        let symbol = dlsym(library, concat!(stringify!($name), "\0").as_ptr().cast());
                        if symbol.is_null() {
                            return Err(format!("WPE WebKit has no {}", stringify!($name)));
                        }
                        std::mem::transmute::<Ptr, unsafe extern "C" fn($($arg),*) $(-> $ret)?>(symbol)
                    },)* })
                }
            }
        }
    };
}

api! {
    webkit_get_major_version: fn() -> c_uint;
    webkit_get_minor_version: fn() -> c_uint;
    wpe_display_headless_new: fn() -> Ptr;
    wpe_display_headless_new_for_device: fn(*const c_char, *mut *mut g::GError) -> Ptr;
    wpe_display_set_primary: fn(Ptr);
    wpe_display_connect: fn(Ptr, *mut *mut g::GError) -> c_int;
    wpe_display_get_drm_device: fn(Ptr) -> Ptr;
    wpe_display_get_settings: fn(Ptr) -> Ptr;
    wpe_display_set_available_input_devices: fn(Ptr, c_uint);
    wpe_settings_set_value: fn(Ptr, *const c_char, *mut g::GVariant, c_int, *mut *mut g::GError) -> c_int;
    wpe_buffer_formats_builder_new: fn(Ptr) -> Ptr;
    wpe_buffer_formats_builder_append_group: fn(Ptr, Ptr, c_int);
    wpe_buffer_formats_builder_append_format: fn(Ptr, u32, u64);
    wpe_buffer_formats_builder_end: fn(Ptr) -> Ptr;
    wpe_view_set_visible: fn(Ptr, c_int);
    wpe_view_map: fn(Ptr);
    wpe_view_focus_in: fn(Ptr);
    wpe_view_get_toplevel: fn(Ptr) -> Ptr;
    wpe_toplevel_resize: fn(Ptr, c_int, c_int) -> c_int;
    wpe_view_buffer_rendered: fn(Ptr, Ptr);
    wpe_toplevel_headless_get_type: fn() -> usize;
    wpe_screen_get_type: fn() -> usize;
    wpe_screen_set_size: fn(Ptr, c_int, c_int);
    wpe_screen_set_physical_size: fn(Ptr, c_int, c_int);
    wpe_screen_set_refresh_rate: fn(Ptr, c_int);
    wpe_screen_sync_observer_get_type: fn() -> usize;
    wpe_view_buffer_released: fn(Ptr, Ptr);
    wpe_view_event: fn(Ptr, Ptr);
    wpe_view_compute_press_count: fn(Ptr, c_double, c_double, c_uint, u32) -> c_uint;
    wpe_event_pointer_button_new: fn(c_int, Ptr, c_int, u32, c_uint, c_uint, c_double, c_double, c_uint) -> Ptr;
    wpe_event_pointer_move_new: fn(c_int, Ptr, c_int, u32, c_uint, c_double, c_double, c_double, c_double) -> Ptr;
    wpe_event_keyboard_new: fn(c_int, Ptr, c_int, u32, c_uint, c_uint, c_uint) -> Ptr;
    wpe_event_unref: fn(Ptr);
    wpe_buffer_dma_buf_get_type: fn() -> usize;
    wpe_buffer_get_width: fn(Ptr) -> c_int;
    wpe_buffer_get_height: fn(Ptr) -> c_int;
    wpe_buffer_dma_buf_get_n_planes: fn(Ptr) -> u32;
    wpe_buffer_dma_buf_get_fd: fn(Ptr, u32) -> c_int;
    wpe_buffer_dma_buf_get_offset: fn(Ptr, u32) -> u32;
    wpe_buffer_dma_buf_get_stride: fn(Ptr, u32) -> u32;
    wpe_buffer_dma_buf_get_modifier: fn(Ptr) -> u64;
    wpe_buffer_take_rendering_fence: fn(Ptr) -> c_int;
    wpe_buffer_set_release_fence: fn(Ptr, c_int);
    wpe_buffer_import_to_pixels: fn(Ptr, *mut *mut g::GError) -> *mut g::GBytes;
    webkit_web_view_get_type: fn() -> usize;
    webkit_web_context_new: fn() -> Ptr;
    webkit_web_context_set_preferred_languages: fn(Ptr, *const *const c_char);
    webkit_web_context_register_uri_scheme: fn(Ptr, *const c_char, unsafe extern "C" fn(Ptr, Ptr), Ptr, Ptr);
    webkit_user_content_manager_new: fn() -> Ptr;
    webkit_user_content_manager_register_script_message_handler: fn(Ptr, *const c_char, *const c_char) -> c_int;
    webkit_user_content_manager_add_script: fn(Ptr, Ptr);
    webkit_user_content_manager_add_style_sheet: fn(Ptr, Ptr);
    webkit_user_style_sheet_new: fn(*const c_char, c_int, c_int, Ptr, Ptr) -> Ptr;
    webkit_user_script_new: fn(*const c_char, c_int, c_int, Ptr, Ptr) -> Ptr;
    webkit_website_policies_get_type: fn() -> usize;
    webkit_web_view_get_wpe_view: fn(Ptr) -> Ptr;
    webkit_web_view_get_settings: fn(Ptr) -> Ptr;
    webkit_web_view_set_background_color: fn(Ptr, *const [c_double; 4]);
    webkit_web_view_load_uri: fn(Ptr, *const c_char);
    webkit_web_view_stop_loading: fn(Ptr);
    webkit_web_view_evaluate_javascript: fn(Ptr, *const c_char, isize, *const c_char, *const c_char, Ptr, Ptr, Ptr);
    webkit_uri_scheme_request_get_path: fn(Ptr) -> *const c_char;
    webkit_uri_scheme_request_get_http_headers: fn(Ptr) -> Ptr;
    webkit_uri_scheme_request_finish_with_response: fn(Ptr, Ptr);
    webkit_uri_scheme_request_finish_error: fn(Ptr, *mut g::GError);
    webkit_uri_scheme_response_new: fn(Ptr, i64) -> Ptr;
    webkit_uri_scheme_response_set_status: fn(Ptr, c_uint, *const c_char);
    webkit_uri_scheme_response_set_content_type: fn(Ptr, *const c_char);
    webkit_uri_scheme_response_set_http_headers: fn(Ptr, Ptr);
    jsc_value_is_string: fn(Ptr) -> c_int;
    jsc_value_to_string: fn(Ptr) -> *mut c_char;
}

/// The start of `WPEDisplayClass` and `WPEViewClass`, up to what is replaced here.
#[repr(C)]
struct DisplayClass {
    parent: gobject::GObjectClass,
    before: [Ptr; 5],
    get_preferred_buffer_formats: unsafe extern "C" fn(Ptr) -> Ptr,
    get_n_screens: unsafe extern "C" fn(Ptr) -> c_uint,
    get_screen: unsafe extern "C" fn(Ptr, c_uint) -> Ptr,
    get_drm_device: Ptr,
    use_explicit_sync: unsafe extern "C" fn(Ptr) -> c_int,
}
#[repr(C)]
struct ToplevelClass {
    parent: gobject::GObjectClass,
    set_title: Ptr,
    get_screen: unsafe extern "C" fn(Ptr) -> Ptr,
}
#[repr(C)]
struct ScreenClass {
    parent: gobject::GObjectClass,
    invalidate: Ptr,
    get_sync_observer: unsafe extern "C" fn(Ptr) -> Ptr,
}
#[repr(C)]
struct SyncClass {
    parent: gobject::GObjectClass,
    start: unsafe extern "C" fn(Ptr),
    stop: unsafe extern "C" fn(Ptr),
    sync: unsafe extern "C" fn(Ptr),
}
#[repr(C)]
struct ViewClass {
    parent: gobject::GObjectClass,
    buffers_changed: Ptr,
    render_buffer:
        unsafe extern "C" fn(Ptr, Ptr, *const c_void, c_uint, *mut *mut g::GError) -> c_int,
}

/// One picture on the graphics card. `fd` stays WPE's own, `fence` is the reader's to close.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct SharedFrame {
    /// What `done` gives back.
    pub buffer: u64,
    /// The same for each picture in the same memory, so a reader imports that once. An address would not do:
    /// WPE replaces its buffers, and a new one can get the address of an old one.
    pub memory: u64,
    pub modifier: u64,
    pub counter: u64,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub offset: u32,
    pub fd: c_int,
    pub fence: c_int,
}

/// The newest picture nobody took.
#[derive(Default)]
pub struct SharedFrames {
    pending: Mutex<Option<(SharedFrame, Instant)>>,
    drawn: AtomicU64,
    taken: AtomicU64,
    age_us: AtomicU64,
}

/// The buffers whose copy is submitted, each with the fence of that copy.
static DONE: Mutex<VecDeque<(u64, c_int)>> = Mutex::new(VecDeque::new());

/// How many states the game sent, how many the page had at its last beat, and how many its newest picture shows. On
/// a page with a CSS animation the first picture after a beat can still be the animation's, one step before the state.
pub static POSTED: AtomicU64 = AtomicU64::new(0);
static SERVED: AtomicU64 = AtomicU64::new(0);
static BEAT_HAS: AtomicU64 = AtomicU64::new(0);
static DRAWN: AtomicU64 = AtomicU64::new(0);

/// The newest picture shows the newest state, or no picture of it is expected: this is another page (0), or the page
/// drew nothing for the last few states, as a hidden HUD does.
pub fn state_drawn() -> bool {
    let drawn = DRAWN.load(Ordering::Acquire);
    let behind = POSTED.load(Ordering::Acquire).saturating_sub(drawn);
    drawn == 0 || behind == 0 || behind > 3
}

/// What `done` gets for a picture that this graphics card cannot copy.
const NOT_COPIED: c_int = -2;

/// The copy of `buffer` is submitted. `fence` signals when it is complete, and is taken over here. After
/// `NOT_COPIED`, this picture and the next ones go through memory.
pub fn done(buffer: u64, fence: c_int) {
    DONE.lock()
        .unwrap_or_else(|error| error.into_inner())
        .push_back((buffer, fence));
    glib::source::idle_add_full(glib::Priority::HIGH, || {
        Page::with(Page::release_done);
        glib::ControlFlow::Break
    });
}

impl SharedFrames {
    /// The newest picture, once.
    pub fn take(&self) -> Option<SharedFrame> {
        let (frame, drawn_at) = self
            .pending
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()?;
        self.taken.fetch_add(1, Ordering::Relaxed);
        let age = drawn_at.elapsed().as_micros() as u64;
        self.age_us.store(age, Ordering::Relaxed);
        Some(frame)
    }
}

/// The page, which lives on the web thread.
struct Page {
    api: Api,
    shared: Arc<Shared>,
    root: PathBuf,
    view: Ptr,
    wpe: Ptr,
    size: (u32, u32),
    buttons: i32,
    counter: u64,
    /// The number of the newest picture that went through memory.
    read: u64,
    /// Set for good by the first picture that the graphics card cannot share.
    in_memory: Option<WholePictures>,
    revival: offscreen::Revival,
    main_loop: glib::MainLoop,
}

thread_local! {
    static PAGE: RefCell<Option<Page>> = const { RefCell::new(None) };
}

impl Page {
    fn with<T>(run: impl FnOnce(&mut Page) -> T) -> Option<T> {
        PAGE.with(|page| {
            page.try_borrow_mut()
                .ok()
                .and_then(|mut page| page.as_mut().map(run))
        })
    }

    /// WebKit finished a picture. One that the game did not take in time goes straight back.
    fn rendered(&mut self, buffer: Ptr) {
        let api = &self.api;
        // SAFETY: WebKit passes a live buffer of this view.
        unsafe {
            gobject::g_object_ref(buffer.cast());
            self.counter += 1;
            gobject::g_object_set_data(buffer.cast(), c"tn-picture".as_ptr(), self.counter as Ptr);
            if self.in_memory.is_some()
                || gobject::g_type_check_instance_is_a(
                    buffer.cast(),
                    (api.wpe_buffer_dma_buf_get_type)(),
                ) == 0
                || (api.wpe_buffer_dma_buf_get_n_planes)(buffer) != 1
            {
                self.read(buffer);
                return self.release(buffer as u64, -1);
            }
            let mut memory =
                gobject::g_object_get_data(buffer.cast(), c"tn-memory".as_ptr()) as u64;
            if memory == 0 {
                memory = self.counter;
                gobject::g_object_set_data(buffer.cast(), c"tn-memory".as_ptr(), memory as Ptr);
            }
            let frame = SharedFrame {
                buffer: buffer as u64,
                memory,
                modifier: (api.wpe_buffer_dma_buf_get_modifier)(buffer),
                counter: self.counter,
                width: (api.wpe_buffer_get_width)(buffer) as u32,
                height: (api.wpe_buffer_get_height)(buffer) as u32,
                stride: (api.wpe_buffer_dma_buf_get_stride)(buffer, 0),
                offset: (api.wpe_buffer_dma_buf_get_offset)(buffer, 0),
                fd: (api.wpe_buffer_dma_buf_get_fd)(buffer, 0),
                fence: (api.wpe_buffer_take_rendering_fence)(buffer),
            };
            if self.counter == 1 {
                println!(
                    "TN_UI_WPE:{{\"pictures\":\"shared\",\"layout\":\"{:#x}\"}}",
                    frame.modifier
                );
            }
            self.shared.pictures.drawn.fetch_add(1, Ordering::Relaxed);
            let missed = self
                .shared
                .pictures
                .pending
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .replace((frame, Instant::now()));
            if let Some((missed, _)) = missed {
                self.release(missed.buffer, missed.fence);
            }
        }
    }

    /// The line of the WebKitGTK page, once a second. `lastRoundTripMs` is a picture's wait for the game.
    fn report(&self) {
        let pictures = &self.shared.pictures;
        let (drawn, taken, age, capture) = match self.in_memory {
            Some(_) => {
                let (drawn, taken, age) = self.shared.frames.counts();
                (drawn, taken, age, "memory")
            }
            None => (
                pictures.drawn.load(Ordering::Relaxed),
                pictures.taken.load(Ordering::Relaxed),
                pictures.age_us.load(Ordering::Relaxed),
                "shared",
            ),
        };
        let age = age as f64 / 1000.0;
        offscreen::emit_snapshot_line(&format!(
            "TN_UI_SNAPSHOT:{{\"counter\":{drawn},\"taken\":{taken},\"ageMs\":{age:.1},\"lastRoundTripMs\":{age:.0},\"capture\":\"{capture}\"}}"
        ));
    }

    /// Publish a picture as the WebKitGTK page does, through memory.
    fn read(&mut self, buffer: Ptr) {
        // SAFETY: the buffer is live, and `rendered` set its number.
        let picture =
            unsafe { gobject::g_object_get_data(buffer.cast(), c"tn-picture".as_ptr()) } as u64;
        if !is_newest(&mut self.read, picture) {
            return;
        }
        let pictures = self.in_memory.get_or_insert_with(|| {
            println!("TN_UI_WPE:{{\"pictures\":\"memory\"}}");
            WholePictures::default()
        });
        let api = &self.api;
        // SAFETY: the buffer is live, and its bytes stay its own.
        unsafe {
            let fence = (api.wpe_buffer_take_rendering_fence)(buffer);
            if fence >= 0 {
                // Nothing else orders the read below after the page's drawing.
                let mut drawn = g::GPollFD {
                    fd: fence,
                    events: g::G_IO_IN as u16,
                    revents: 0,
                };
                g::g_poll(&mut drawn, 1, 100);
                drop(OwnedFd::from_raw_fd(fence));
            }
            let mut error: *mut g::GError = null_mut();
            let bytes = (api.wpe_buffer_import_to_pixels)(buffer, &mut error);
            if bytes.is_null() {
                let reason = CStr::from_ptr((*error).message).to_string_lossy();
                static ONCE: std::sync::Once = std::sync::Once::new();
                ONCE.call_once(|| {
                    eprintln!("TN_UI_WPE_REFUSED: the page's pictures cannot be read, so the game has no HUD: {reason}. TN_UI_WPE=0 starts it with the WebKitGTK page.")
                });
                return g::g_error_free(error);
            }
            let mut length = 0;
            let data = g::g_bytes_get_data(bytes, &mut length);
            pictures.publish(
                &self.shared.frames,
                std::slice::from_raw_parts(data.cast(), length),
                (api.wpe_buffer_get_width)(buffer) as u32,
                (api.wpe_buffer_get_height)(buffer) as u32,
            );
        }
    }

    fn release(&self, buffer: u64, fence: c_int) {
        let buffer = buffer as Ptr;
        // SAFETY: `rendered` took a reference for this release.
        unsafe {
            if fence >= 0 {
                (self.api.wpe_buffer_set_release_fence)(buffer, fence);
            }
            (self.api.wpe_view_buffer_released)(self.wpe, buffer);
            gobject::g_object_unref(buffer.cast());
        }
    }

    fn release_done(&mut self) {
        loop {
            let next = DONE
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .pop_front();
            let Some((buffer, fence)) = next else { return };
            if fence == NOT_COPIED {
                if self.in_memory.is_none() {
                    // SAFETY: `rendered` took a reference, so the buffer is live.
                    let layout =
                        unsafe { (self.api.wpe_buffer_dma_buf_get_modifier)(buffer as Ptr) };
                    eprintln!(
                        "Warning: TN_UI_WPE_REFUSED: the game's graphics device cannot read the page's picture (layout {layout:#x}). Another graphics card draws the page, or the driver has no import. The pictures go through memory."
                    );
                }
                self.read(buffer as Ptr);
            }
            self.release(buffer, fence);
        }
    }

    fn evaluate(&self, script: &str) {
        // SAFETY: the script is copied before the call returns.
        unsafe {
            (self.api.webkit_web_view_evaluate_javascript)(
                self.view,
                script.as_ptr().cast(),
                script.len() as isize,
                null(),
                null(),
                null_mut(),
                null_mut(),
                null_mut(),
            );
        }
    }

    fn pointer(&mut self, kind: &str, nx: f32, ny: f32, buttons: i32) {
        const DOWN: c_int = 1;
        const UP: c_int = 2;
        const MOVE: c_int = 3;
        let cancelled = kind == "pointercancel";
        if cancelled {
            self.shared.set_keyboard_captured(false);
            self.evaluate("document.activeElement && document.activeElement.blur()");
        }
        let next = if cancelled { 0 } else { buttons };
        let at = |part: f32, size: u32| {
            if cancelled {
                -1.0
            } else {
                f64::from(part) * f64::from(size)
            }
        };
        let (x, y) = (at(nx, self.size.0), at(ny, self.size.1));
        let time = (glib::monotonic_time() / 1000) as u32;
        // SAFETY: the view is live, and each event is released after the view took it.
        unsafe {
            if kind == "pointerdown" {
                (self.api.wpe_view_focus_in)(self.wpe);
            }
            // DOM buttons are left/right/middle = 1/2/4, WPE's numbers 1/3/2, and its held buttons start at bit 8.
            let held = |buttons: i32| {
                ((buttons & 1) << 8 | (buttons & 4) << 7 | (buttons & 2) << 9) as c_uint
            };
            if kind == "pointermove" {
                let event = (self.api.wpe_event_pointer_move_new)(
                    MOVE,
                    self.wpe,
                    0,
                    time,
                    held(next),
                    x,
                    y,
                    0.0,
                    0.0,
                );
                (self.api.wpe_view_event)(self.wpe, event);
                (self.api.wpe_event_unref)(event);
            } else {
                let changed = self.buttons ^ next;
                for (mask, button) in [(1, 1), (2, 3), (4, 2)] {
                    if changed & mask == 0 {
                        continue;
                    }
                    let kind = if next & mask != 0 { DOWN } else { UP };
                    // WPE wants the buttons as they are after this one.
                    self.buttons ^= mask;
                    let presses = if kind == DOWN {
                        (self.api.wpe_view_compute_press_count)(self.wpe, x, y, button, time)
                    } else {
                        0
                    };
                    let event = (self.api.wpe_event_pointer_button_new)(
                        kind,
                        self.wpe,
                        0,
                        time,
                        held(self.buttons),
                        button,
                        x,
                        y,
                        presses,
                    );
                    (self.api.wpe_view_event)(self.wpe, event);
                    (self.api.wpe_event_unref)(event);
                }
            }
        }
        self.buttons = next;
    }
}

impl Page {
    /// An X11 key. GDK reads the keyboard layout, as for the WebKitGTK page: both count keys and symbols as X11.
    fn key(&self, keycode: u32, state: u32, group: u32, time: u32, down: bool) {
        let Some(keymap) = gtk::gdk::Display::default()
            .and_then(|display| gtk::gdk::Keymap::for_display(&display))
        else {
            return;
        };
        let held = gtk::gdk::ModifierType::from_bits_truncate(state);
        let Some((symbol, _, _, _)) = keymap.translate_keyboard_state(keycode, held, group as i32)
        else {
            return;
        };
        // X11 has Shift, Lock, Control, Alt, Super in bits 0, 1, 2, 3, 6; WPE Control, Shift, Alt, Meta, Lock in 0 to 4.
        let bit = |from: u32, to: u32| (state >> from & 1) << to;
        let modifiers = bit(2, 0) | bit(0, 1) | bit(3, 2) | bit(6, 3) | bit(1, 4);
        // SAFETY: the view is live, and the event is released after the view took it.
        unsafe {
            let kind = if down { 7 } else { 8 };
            let event = (self.api.wpe_event_keyboard_new)(
                kind, self.wpe, 0, time, modifiers, keycode, symbol,
            );
            (self.api.wpe_view_event)(self.wpe, event);
            (self.api.wpe_event_unref)(event);
        }
    }
}

/// Runs the commands the game queued. Called on the web thread.
pub fn service() {
    let mut news = false;
    Page::with(|page| {
        while let Some(command) = page.shared.take_command() {
            news |= !matches!(command, Command::Stop | Command::Resize { .. });
            match command {
                Command::Stop => return page.main_loop.quit(),
                Command::Resize { width, height } => {
                    if (width, height) != page.size && width > 0 && height > 0 {
                        page.size = (width, height);
                        // SAFETY: the view keeps its toplevel, and the screen lives until the process ends.
                        unsafe {
                            let screen = SCREEN.with(|screen| screen.get());
                            (page.api.wpe_screen_set_size)(screen, width as c_int, height as c_int);
                            let toplevel = (page.api.wpe_view_get_toplevel)(page.wpe);
                            (page.api.wpe_toplevel_resize)(
                                toplevel,
                                width as c_int,
                                height as c_int,
                            );
                        }
                    }
                }
                Command::Post(frame) => {
                    SERVED.fetch_add(1, Ordering::Relaxed);
                    page.evaluate(&format!(
                        "window.__tnUiReceive && window.__tnUiReceive({})",
                        offscreen::serde_frame(&frame)
                    ))
                }
                Command::Pointer {
                    kind,
                    nx,
                    ny,
                    buttons,
                    ..
                } => page.pointer(&kind, nx, ny, buttons),
                Command::Key {
                    keycode,
                    modifiers,
                    group,
                    time,
                    down,
                } => page.key(keycode, modifiers, group, time, down),
            }
        }
    });
    // After the news itself, so the picture that this starts shows it.
    if news {
        CLOCK.with(|clock| clock.borrow_mut().news(Instant::now()));
        answer_when_due();
    }
}

unsafe extern "C" fn preferred_formats(_display: Ptr) -> Ptr {
    FORMATS.with(|formats| formats.get())
}
/// A new class, `name`, which is `parent` with the changes that `init` makes.
unsafe fn derived(parent: usize, name: &CStr, init: unsafe extern "C" fn(Ptr, Ptr)) -> usize {
    let mut query = std::mem::zeroed::<gobject::GTypeQuery>();
    gobject::g_type_query(parent, &mut query);
    gobject::g_type_register_static_simple(
        parent,
        name.as_ptr(),
        query.class_size,
        Some(init),
        query.instance_size,
        None,
        0,
    )
}
unsafe extern "C" fn screen_class(class: Ptr, _: Ptr) {
    (*class.cast::<ScreenClass>()).get_sync_observer = screen_sync;
}
unsafe extern "C" fn sync_class(class: Ptr, _: Ptr) {
    (*class.cast::<SyncClass>()).start = start_beats;
    (*class.cast::<SyncClass>()).stop = stop_beats;
}
unsafe extern "C" fn one_screen(_display: Ptr) -> c_uint {
    1
}
unsafe extern "C" fn the_screen(_display: Ptr, index: c_uint) -> Ptr {
    if index == 0 {
        SCREEN.with(|screen| screen.get())
    } else {
        null_mut()
    }
}
unsafe extern "C" fn window_screen(_toplevel: Ptr) -> Ptr {
    SCREEN.with(|screen| screen.get())
}
unsafe extern "C" fn screen_sync(_screen: Ptr) -> Ptr {
    SYNC.with(|sync| sync.get())
}
/// The page wants beats. The first one comes from the loop, because WebKit holds its lock here.
unsafe extern "C" fn start_beats(_sync: Ptr) {
    BEATING.with(|beating| beating.set(true));
    CLOCK.with(|clock| {
        let mut clock = clock.borrow_mut();
        if clock.due.is_none() {
            clock.drawn(Instant::now());
        }
    });
    answer_when_due();
}
unsafe extern "C" fn stop_beats(_sync: Ptr) {
    BEATING.with(|beating| beating.set(false));
}
unsafe extern "C" fn explicit_sync(_display: Ptr) -> c_int {
    1
}
thread_local! {
    static FORMATS: std::cell::Cell<Ptr> = const { std::cell::Cell::new(null_mut()) };
    static SCREEN: std::cell::Cell<Ptr> = const { std::cell::Cell::new(null_mut()) };
    static SYNC: std::cell::Cell<Ptr> = const { std::cell::Cell::new(null_mut()) };
    /// The page asked for beats: something on it changes or animates.
    static BEATING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static CLOCK: RefCell<Clock> = const { RefCell::new(Clock::new(60_000)) };
    /// The pictures since the last beat, and how many beats in a row had two.
    static SHOWN: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static DOUBLE: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    /// For how many beats the page counts as one with a CSS animation. Then second pictures must show it again.
    static ANIMATES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    /// The view and the picture that WebKit waits to hear about, and the number of the timer that will answer.
    static WAITING: std::cell::Cell<Option<(usize, usize)>> = const { std::cell::Cell::new(None) };
    static TIMER: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// When the page gets its next beat: at once after news from the game, otherwise once for each refresh of the
/// screen. The beat drives the
/// page's own drawing, and the answer that a picture was shown, which is the only clock of a CSS animation: with an
/// answer at once, a page with one drew 190 pictures a second, and none but the newest reached the game.
struct Clock {
    last: Option<Instant>,
    /// How much earlier than `interval` the next beat may come, saved up by the later ones.
    early: Duration,
    /// News started the last beat, so the next ones are expected with the game's frames.
    follows: bool,
    due: Option<Instant>,
    /// How often a beat that drew nothing comes again soon. A page at rest listens to the beats only after it has
    /// handled its news, so the beat that comes at once with the news is too early for it.
    repeats: u32,
    /// One refresh of the screen.
    period: Duration,
}

impl Clock {
    const fn new(refresh_mhz: u32) -> Self {
        let period = Duration::from_micros(1_000_000_000 / refresh_mhz as u64);
        Self {
            last: None,
            early: Self::part(period, 72),
            follows: false,
            due: None,
            repeats: 0,
            period,
        }
    }

    const fn part(period: Duration, percent: u64) -> Duration {
        Duration::from_micros(period.as_micros() as u64 * percent / 100)
    }
    /// The mean over time is not shorter than this, however often the game sends news. Shorter than a refresh, so
    /// that a page on its own saves up what the next news needs.
    fn interval(&self) -> Duration {
        Self::part(self.period, 90)
    }
    fn early_limit(&self) -> Duration {
        Self::part(self.period, 72)
    }

    /// A beat went out, or WebKit drew a picture without one.
    fn drawn(&mut self, now: Instant) {
        // A page that follows the game waits longer than a frame, so the frame's news comes first.
        let interval = if self.follows {
            Self::part(self.period, 120)
        } else {
            self.period
        };
        self.due = Some(self.last.map_or(now, |last| (last + interval).max(now)));
        self.follows = false;
    }

    /// The page got a state or an input. Its next picture starts now, if the rate allows.
    fn news(&mut self, now: Instant) {
        self.follows = true;
        self.repeats = 3;
        if let (Some(due), Some(last)) = (self.due, self.last) {
            self.due = Some(due.min((last + self.interval() - self.early).max(now)));
        }
    }

    /// A beat goes out. `quiet`: the page drew nothing since the last one, so that one cost nothing.
    fn answered(&mut self, now: Instant, quiet: bool) {
        if quiet {
            self.early = self.early_limit();
        } else if let Some(last) = self.last {
            self.early = (self.early + (now - last))
                .saturating_sub(self.interval())
                .min(self.early_limit());
        }
        self.last = Some(now);
        self.due = None;
    }

    /// After a beat to a page at rest: the next ones come 2, 4 and 8 ms later, until the page draws.
    fn repeat(&mut self, now: Instant, quiet: bool) {
        if !quiet {
            self.repeats = 0;
        } else if self.repeats > 0 {
            self.due = Some(now + Duration::from_millis(16 >> self.repeats));
            self.repeats -= 1;
        }
    }
}

/// Answers the waiting picture at the time that the clock says. A later call replaces the time.
fn answer_when_due() {
    let Some(due) = CLOCK.with(|clock| clock.borrow().due) else {
        return;
    };
    let timer = TIMER.with(|timer| {
        timer.set(timer.get() + 1);
        timer.get()
    });
    glib::source::timeout_add_local_full(
        due.saturating_duration_since(Instant::now()),
        glib::Priority::HIGH,
        move || {
            if TIMER.with(|newest| newest.get()) == timer {
                beat();
            }
            glib::ControlFlow::Break
        },
    );
}

/// One beat: the last picture is shown, and the page may draw the next one.
fn beat() {
    let shown = SHOWN.with(|shown| shown.replace(0));
    CLOCK.with(|clock| clock.borrow_mut().answered(Instant::now(), shown == 0));
    // WebKit draws a CSS animation again at once after the answer, without the page's news, and then a second time
    // with it. So the page gets a head start, and one picture shows both. A page that is late shows its news one
    // refresh later.
    if ANIMATES.with(|beats| beats.replace(beats.get().saturating_sub(1))) > 0 {
        glib::source::timeout_add_local_full(
            Duration::from_millis(3),
            glib::Priority::HIGH,
            || {
                answer();
                glib::ControlFlow::Break
            },
        );
    } else {
        answer();
    }
    // Three in a row, because one late picture also makes two in a beat.
    let double = shown > 1;
    let row = DOUBLE.with(|row| row.replace(if double { row.get() + 1 } else { 0 }));
    if double && row == 2 {
        ANIMATES.with(|beats| beats.set(60));
    }
    BEAT_HAS.store(SERVED.load(Ordering::Relaxed), Ordering::Relaxed);
    if BEATING.with(|beating| beating.get()) {
        let sync = SYNC.with(|sync| sync.get());
        // SAFETY: the object lives until the process ends, and `sync` is the parent's own function.
        unsafe {
            let class = (*sync.cast::<gobject::GTypeInstance>())
                .g_class
                .cast::<SyncClass>();
            ((*class).sync)(sync);
        }
        CLOCK.with(|clock| {
            let (mut clock, now) = (clock.borrow_mut(), Instant::now());
            clock.drawn(now);
            clock.repeat(now, shown == 0);
        });
        answer_when_due();
    }
}

fn answer() {
    let Some((view, buffer)) = WAITING.with(|waiting| waiting.take()) else {
        return;
    };
    Page::with(|page| {
        // SAFETY: the view lives as long as the page, and `render_buffer` took a reference to the buffer.
        unsafe { (page.api.wpe_view_buffer_rendered)(view as Ptr, buffer as Ptr) }
    });
    // SAFETY: the reference of `render_buffer`.
    unsafe { gobject::g_object_unref(buffer as *mut gobject::GObject) };
}

unsafe extern "C" fn render_buffer(
    view: Ptr,
    buffer: Ptr,
    _: *const c_void,
    _: c_uint,
    _: *mut *mut g::GError,
) -> c_int {
    Page::with(|page| page.rendered(buffer));
    DRAWN.store(BEAT_HAS.load(Ordering::Relaxed), Ordering::Release);
    answer(); // WebKit waits for one picture at a time
    let buffer = gobject::g_object_ref(buffer.cast()) as usize;
    WAITING.with(|waiting| waiting.set(Some((view as usize, buffer))));
    CLOCK.with(|clock| {
        let mut clock = clock.borrow_mut();
        if clock.due.is_none() {
            clock.drawn(Instant::now());
        }
    });
    answer_when_due();
    // The beat already sets the rate, so the picture it started does not wait for the next beat. A second picture in
    // one beat is a CSS animation, which draws again after each answer.
    if BEATING.with(|beating| beating.get()) {
        let first = SHOWN.with(|shown| shown.replace(shown.get() + 1)) == 0;
        if first && ANIMATES.with(|beats| beats.get()) == 0 {
            glib::source::idle_add_local_full(glib::Priority::HIGH, || {
                answer();
                glib::ControlFlow::Break
            });
        }
    }
    1
}

unsafe extern "C" fn message(_manager: Ptr, value: Ptr, focus: Ptr) {
    Page::with(|page| {
        if (page.api.jsc_value_is_string)(value) == 0 {
            return;
        }
        let text = (page.api.jsc_value_to_string)(value);
        let string = CStr::from_ptr(text).to_string_lossy().into_owned();
        g::g_free(text.cast());
        if focus.is_null() {
            page.shared.push_inbound(string);
        } else {
            page.shared.set_keyboard_captured(string == "1");
        }
    });
}

/// The page's process is gone, and the page with it. `reason` is a number in the place of the pointer.
pub(crate) unsafe extern "C" fn terminated(_view: Ptr, reason: Ptr, _: Ptr) {
    DRAWN.store(0, Ordering::Release); // no present waits for it
    let reason = reason as usize;
    let shared = Page::with(|page| {
        page.shared.page_is_gone();
        page.buttons = 0;
        Arc::clone(&page.shared)
    });
    let Some(shared) = shared else { return };
    shared.when_the_game_goes_on(move || {
        eprintln!(
            "TN_UI_WPE_PAGE_DIED: {}",
            ["crashed", "used too much memory", "was ended"]
                .get(reason)
                .unwrap_or(&"?")
        );
        let next = Page::with(|page| {
            Some((
                page.api.webkit_web_view_load_uri,
                page.view,
                page.revival.next(Instant::now())?,
            ))
        });
        // Outside the borrow: it calls back into the page.
        if let Some((load, view, uri)) = next.flatten() {
            // SAFETY: the view lives as long as the page, and the loop that runs this ends before both.
            unsafe { load(view, CString::new(uri).unwrap_or_default().as_ptr()) };
        }
    });
}

unsafe extern "C" fn serve(request: Ptr, _: Ptr) {
    use glib::translate::*;
    Page::with(|page| {
        let api = &page.api;
        let path = (api.webkit_uri_scheme_request_get_path)(request);
        let path = if path.is_null() {
            String::new()
        } else {
            CStr::from_ptr(path).to_string_lossy().into_owned()
        };
        let headers = (api.webkit_uri_scheme_request_get_http_headers)(request);
        let headers: Option<soup::MessageHeaders> =
            from_glib_none(headers.cast::<soup::ffi::SoupMessageHeaders>());
        let range = headers.and_then(|headers| headers.one("Range"));
        match offscreen::staged_file(&page.root, &path, range.as_deref()) {
            Some(file) => {
                let body = glib::Bytes::from_owned(file.body);
                let stream = gtk::gio::MemoryInputStream::from_bytes(&body);
                let raw: *mut gtk::gio::ffi::GMemoryInputStream = stream.to_glib_none().0;
                let response = (api.webkit_uri_scheme_response_new)(raw.cast(), body.len() as i64);
                let kind = CString::new(file.content_type).unwrap_or_default();
                (api.webkit_uri_scheme_response_set_content_type)(response, kind.as_ptr());
                let headers = soup::MessageHeaders::new(soup::MessageHeadersType::Response);
                headers.append("Accept-Ranges", "bytes");
                if let Some(range) = &file.content_range {
                    headers.append("Content-Range", range);
                    (api.webkit_uri_scheme_response_set_status)(
                        response,
                        206,
                        c"Partial Content".as_ptr(),
                    );
                } else {
                    (api.webkit_uri_scheme_response_set_status)(response, 200, c"OK".as_ptr());
                }
                let headers: *mut soup::ffi::SoupMessageHeaders = headers.to_glib_full();
                (api.webkit_uri_scheme_response_set_http_headers)(response, headers.cast());
                (api.webkit_uri_scheme_request_finish_with_response)(request, response);
                gobject::g_object_unref(response.cast());
            }
            None => {
                let error = glib::Error::new(
                    gtk::gio::IOErrorEnum::NotFound,
                    &format!("threenative://{path} is not in the staged UI"),
                );
                let raw: *const g::GError = error.to_glib_none().0;
                (api.webkit_uri_scheme_request_finish_error)(request, raw.cast_mut());
            }
        }
    });
}

unsafe fn connect(
    object: Ptr,
    signal: &CStr,
    handler: unsafe extern "C" fn(Ptr, Ptr, Ptr),
    data: Ptr,
) {
    let handler =
        std::mem::transmute::<unsafe extern "C" fn(Ptr, Ptr, Ptr), unsafe extern "C" fn()>(handler);
    gobject::g_signal_connect_data(object.cast(), signal.as_ptr(), Some(handler), data, None, 0);
}

/// Whether `picture` is newer than all before it. The game may refuse a picture after a newer one was read,
/// and a still page would keep the old one on the screen.
fn is_newest(newest: &mut u64, picture: u64) -> bool {
    let newer = picture > *newest;
    *newest = picture.max(*newest);
    newer
}

/// WPEAvailableInputDevices.
const MOUSE_AND_KEYBOARD: c_uint = 1 | 2;

/// The player gives the page mouse events only, on a touchscreen too. WPE offers touch events whatever the devices are,
/// and a page then shows its touch controls: the usual question is `"ontouchstart" in window`. WebKit has no setting.
const NO_TOUCH: &CStr = c"for (const owner of [window, Document.prototype, Element.prototype, HTMLElement.prototype])
  for (const name of ['ontouchstart', 'ontouchmove', 'ontouchend', 'ontouchcancel']) delete owner[name];";

/// The font of a form control that the page does not style. WPE gives it the text font at 16 px, a browser and the
/// WebKitGTK page the desktop's own. `font` is GTK's ("Noto Sans 10") and `dpi` its `gtk-xft-dpi`, in 1/1024.
fn control_style(font: &str, dpi: i32) -> Option<String> {
    let font = gtk::pango::FontDescription::from_string(font);
    let family = font.family()?.replace(['"', '\\', ';', '}'], "");
    let dpi = if dpi > 0 {
        f64::from(dpi) / 1024.0
    } else {
        96.0
    };
    let size = (f64::from(font.size()) / f64::from(gtk::pango::SCALE) * dpi / 72.0).floor();
    (size >= 1.0).then(|| format!("button,input,select,textarea{{font:{size}px \"{family}\"}}"))
}

/// The page's language from a locale's name: "pt_BR.UTF-8" is "pt-BR", and the C locale is American English.
fn page_language(locale: &str) -> String {
    match locale.split(['.', '@']).next().unwrap_or_default() {
        "" | "C" | "POSIX" => "en-US".into(),
        name => name.replace('_', "-"),
    }
}

/// Whether WebKit's sandbox starts here. WebKit ends the whole game when it is on and does not.
fn sandbox_starts(bwrap: &str) -> bool {
    // The namespaces of WebKit's page process and of its bus proxy.
    let probe = std::process::Command::new(bwrap)
        .args([
            "--unshare-uts",
            "--unshare-pid",
            "--unshare-ipc",
            "--unshare-net",
            "--new-session",
        ])
        .args([
            "--ro-bind",
            "/",
            "/",
            "--dev",
            "/dev",
            "--proc",
            "/proc",
            "--tmpfs",
            "/tmp",
        ])
        .args(["--", "/usr/bin/xdg-dbus-proxy", "--version"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    let Ok(mut probe) = probe else { return false };
    // The game waits for the page, so a sandbox that hangs counts as one that does not start.
    let end = Instant::now() + Duration::from_secs(2);
    while Instant::now() < end {
        match probe.try_wait() {
            Ok(None) => std::thread::sleep(Duration::from_millis(2)),
            done => return done.is_ok_and(|status| status.is_some_and(|status| status.success())),
        }
    }
    let _ = probe.kill();
    let _ = probe.wait();
    false
}

/// `refusal` for this process. Nothing of WPE is started when there is a reason.
pub fn refused() -> Option<&'static str> {
    let flag = std::env::var("TN_UI_WPE").ok();
    let (layouts, _, card) = screen_facts();
    // The system's loader for graphics functions (libepoxy) ends the page's process where this one is missing. Each
    // desktop has it, a small system may not.
    // SAFETY: a system library that stays loaded.
    if flag.as_deref() != Some("0") && unsafe { dlopen(c"libGLESv2.so.2".as_ptr(), RTLD_NOW) }.is_null() {
        return Some("this system has no libGLESv2.so.2 (Debian: libgles2, Fedora: libglvnd-gles)");
    }
    let why = refusal(flag.as_deref(), &layouts, card, &cards())?;
    // Without WebKitGTK the choice is this page or none.
    if flag.is_none() && crate::lazy::load("webkit_", c"libwebkit2gtk-4.1.so.0").is_err() {
        return refusal(Some("1"), &layouts, card, &cards());
    }
    Some(why)
}

/// The web thread of a WPE page. The error says why WPE cannot start here, and then none of its types exist yet.
pub fn web_thread(
    root: PathBuf,
    width: u32,
    height: u32,
    shared: Arc<Shared>,
    ready: &Sender<bool>,
) -> Result<(), String> {
    // A package carries WPE WebKit in `wpe/` beside its `ui/`, with its helper programs (v8_main.cpp names them).
    let api = Api::load(&root.with_file_name("wpe").join("lib/libWPEWebKit-2.0.so.1"))?;
    // After WebKit, so that both use one copy: the carried one where the package has it.
    crate::lazy::load("soup_", c"libsoup-3.0.so.0")?;
    // SAFETY: two getters without state.
    let version = unsafe {
        (
            (api.webkit_get_major_version)(),
            (api.webkit_get_minor_version)(),
        )
    };
    if version < (2, 54) {
        // The classes below have another layout there.
        return Err(format!(
            "WPE WebKit {}.{} is older than 2.54",
            version.0, version.1
        ));
    }
    // Ubuntu 24.04 lets no program of a game start it. The page is the game's own, and the WebKitGTK page has none either.
    let sandbox = sandbox_starts("/usr/bin/bwrap");
    if !sandbox {
        // The player made the entry before it had threads (v8_main.cpp), so this only replaces its value.
        std::env::set_var("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS", "1");
    }
    // At most 120 pictures a second: on a 240 Hz screen 240 of them took 0.7 ms of each frame of a large game, 120 none.
    let (mut layouts, refresh, card) = screen_facts();
    let refresh = refresh.clamp(60_000, 120_000);
    // Every device reads a linear picture, and so does the memory path.
    if !layouts.contains(&0) {
        layouts.push(0);
    }
    CLOCK.with(|clock| *clock.borrow_mut() = Clock::new(refresh));
    gtk::init().map_err(|error| error.to_string())?; // the display and its keyboard layout, no widget
    let main_loop = glib::MainLoop::new(None, false);
    // SAFETY: every object here is created, used and released on this thread.
    unsafe {
        let mut error: *mut g::GError = null_mut();
        let mut display = null_mut();
        if let Some(node) = node_of(card, &cards()).and_then(|node| CString::new(node).ok()) {
            display = (api.wpe_display_headless_new_for_device)(node.as_ptr(), null_mut());
        }
        if display.is_null() {
            display = (api.wpe_display_headless_new)();
        }
        if display.is_null() || (api.wpe_display_connect)(display, &mut error) == 0 {
            return Err("WPE WebKit has no headless display here".into());
        }
        (api.wpe_display_set_primary)(display);
        let device = (api.wpe_display_get_drm_device)(display);
        let builder = (api.wpe_buffer_formats_builder_new)(device);
        (api.wpe_buffer_formats_builder_append_group)(builder, device, 0);
        for layout in layouts {
            (api.wpe_buffer_formats_builder_append_format)(builder, AR24, layout);
        }
        let formats = (api.wpe_buffer_formats_builder_end)(builder);
        FORMATS.with(|slot| slot.set(formats));
        // Before anything asks: the display keeps its first answer.
        let class = (*display.cast::<gobject::GTypeInstance>())
            .g_class
            .cast::<DisplayClass>();
        (*class).get_preferred_buffer_formats = preferred_formats;
        (*class).use_explicit_sync = explicit_sync;
        // Without a screen WebKit draws on a timer of its own, 16 ms apart and in step with nothing.
        let screen = gobject::g_object_new(
            derived((api.wpe_screen_get_type)(), c"TnUiScreen", screen_class),
            c"id".as_ptr(),
            1 as c_uint,
            null::<c_char>(),
        )
        .cast::<c_void>();
        (api.wpe_screen_set_size)(screen, width as c_int, height as c_int);
        (api.wpe_screen_set_physical_size)(
            screen,
            (width * 254 / 960) as c_int,
            (height * 254 / 960) as c_int,
        );
        (api.wpe_screen_set_refresh_rate)(screen, refresh as c_int);
        SCREEN.with(|slot| slot.set(screen));
        SYNC.with(|slot| {
            slot.set(
                gobject::g_object_new(
                    derived(
                        (api.wpe_screen_sync_observer_get_type)(),
                        c"TnUiScreenSync",
                        sync_class,
                    ),
                    null::<c_char>(),
                )
                .cast(),
            )
        });
        (*class).get_n_screens = one_screen;
        (*class).get_screen = the_screen;
        // The page asks its window for the screen. A headless window has none, and the page then gets the timer.
        let toplevel = gobject::g_type_class_ref((api.wpe_toplevel_headless_get_type)())
            .cast::<ToplevelClass>();
        (*toplevel).get_screen = window_screen;

        // A headless display names no device, and the page then has no mouse: `@media (hover:hover)` is false, where
        // Tailwind puts each `hover:` class.
        (api.wpe_display_set_available_input_devices)(display, MOUSE_AND_KEYBOARD);

        // What the WebKitGTK page reads from GTK itself: the desktop's font, its hinting (it decides the width of
        // small text, and WPE's own default is another one), whether motion is reduced and whether it is dark.
        let mut controls = None;
        if let Some(desktop) = gtk::Settings::default() {
            let dark = desktop.is_gtk_application_prefer_dark_theme()
                || desktop
                    .gtk_theme_name()
                    .is_some_and(|name| name.to_lowercase().ends_with("-dark"));
            controls = desktop
                .gtk_font_name()
                .and_then(|name| control_style(&name, desktop.gtk_xft_dpi()));
            let settings = (api.wpe_display_get_settings)(display);
            let still = std::env::var("TN_UI_REDUCED_MOTION")
                .map_or(!desktop.is_gtk_enable_animations(), |pin| pin == "1");
            let font = desktop.gtk_font_name().map(|name| name.to_variant());
            let hinting = match desktop
                .property::<Option<String>>("gtk-xft-hintstyle")
                .as_deref()
            {
                _ if desktop.property::<i32>("gtk-xft-hinting") == 0 => 0u8,
                Some("hintnone") => 0,
                Some("hintslight") => 1,
                Some("hintfull") => 3,
                _ => 2,
            };
            for (key, value) in [
                (
                    c"/wpe-platform/font-hinting-style",
                    Some(hinting.to_variant()),
                ),
                (c"/wpe-platform/font-name", font),
                (c"/wpe-platform/reduced-motion", Some(still.to_variant())),
                (c"/wpe-platform/dark-mode", Some(dark.to_variant())),
            ] {
                if let Some(value) = value {
                    (api.wpe_settings_set_value)(
                        settings,
                        key.as_ptr(),
                        value.to_glib_none().0,
                        1,
                        null_mut(),
                    );
                }
            }
        }

        let context = (api.webkit_web_context_new)();
        let language = CString::new(page_language(&glib::language_names()[0])).unwrap_or_default();
        (api.webkit_web_context_set_preferred_languages)(
            context,
            [language.as_ptr(), null()].as_ptr(),
        );
        (api.webkit_web_context_register_uri_scheme)(
            context,
            c"threenative".as_ptr(),
            serve,
            null_mut(),
            null_mut(),
        );
        let manager = (api.webkit_user_content_manager_new)();
        connect(
            manager,
            c"script-message-received::tnHost",
            message,
            null_mut(),
        );
        connect(
            manager,
            c"script-message-received::tnKeyFocus",
            message,
            1 as Ptr,
        );
        (api.webkit_user_content_manager_register_script_message_handler)(
            manager,
            c"tnHost".as_ptr(),
            null(),
        );
        (api.webkit_user_content_manager_register_script_message_handler)(
            manager,
            c"tnKeyFocus".as_ptr(),
            null(),
        );
        let select =
            CString::new(offscreen::NATIVE_SELECT_SCRIPT).expect("the script has no zero byte");
        (api.webkit_user_content_manager_add_script)(
            manager,
            (api.webkit_user_script_new)(select.as_ptr(), 1, 0, null_mut(), null_mut()),
        );
        (api.webkit_user_content_manager_add_script)(
            manager,
            (api.webkit_user_script_new)(NO_TOUCH.as_ptr(), 0, 0, null_mut(), null_mut()),
        );
        let order = CString::new(offscreen::LAYER_ORDER_STYLE).expect("the style has no zero byte");
        (api.webkit_user_content_manager_add_style_sheet)(
            manager,
            (api.webkit_user_style_sheet_new)(order.as_ptr(), 0, 0, null_mut(), null_mut()),
        );
        if let Some(style) = controls.and_then(|style| CString::new(style).ok()) {
            (api.webkit_user_content_manager_add_style_sheet)(
                manager,
                (api.webkit_user_style_sheet_new)(style.as_ptr(), 0, 0, null_mut(), null_mut()),
            );
        }
        // No refusal comes after this, so the game goes on. The next lines wait for GStreamer, which reads every
        // plugin on the first start.
        if ready.send(true).is_err() {
            return Ok(());
        }
        // Without an audio sink the page's process dies on the first media element that loads, so on such a
        // system none does: each one fails as it does for a film that a browser cannot decode.
        let mut policy = null::<c_char>();
        if !offscreen::gstreamer_has(c"autoaudiosink") {
            eprintln!("{}", offscreen::MEDIA_UNAVAILABLE);
            policy = c"media-src 'none'".as_ptr();
        }
        let policies = gobject::g_object_new(
            (api.webkit_website_policies_get_type)(),
            c"autoplay".as_ptr(),
            0 as c_int,
            null::<c_char>(),
        );
        let view: Ptr = gobject::g_object_new(
            (api.webkit_web_view_get_type)(),
            c"display".as_ptr(),
            display,
            c"web-context".as_ptr(),
            context,
            c"user-content-manager".as_ptr(),
            manager,
            c"website-policies".as_ptr(),
            policies,
            c"default-content-security-policy".as_ptr(),
            policy,
            null::<c_char>(),
        )
        .cast();
        (api.webkit_web_view_set_background_color)(view, &[0.0; 4]);
        let settings = (api.webkit_web_view_get_settings)(view);
        let set = |name: &CStr, on: c_int| {
            gobject::g_object_set(settings.cast(), name.as_ptr(), on, null::<c_char>())
        };
        set(
            c"enable-write-console-messages-to-stdout",
            c_int::from(std::env::var_os("TN_UI_CONSOLE").is_some()),
        );
        connect(view, c"web-process-terminated", terminated, null_mut());
        let wpe = (api.webkit_web_view_get_wpe_view)(view);
        let class = (*wpe.cast::<gobject::GTypeInstance>())
            .g_class
            .cast::<ViewClass>();
        (*class).render_buffer = render_buffer;

        PAGE.with(|page| {
            *page.borrow_mut() = Some(Page {
                api,
                shared: Arc::clone(&shared),
                root,
                view,
                wpe,
                size: (width, height),
                buttons: 0,
                counter: 0,
                read: 0,
                in_memory: None,
                revival: Default::default(),
                main_loop: main_loop.clone(),
            });
        });
        // Outside the borrow: these call back into the page.
        let calls = Page::with(|page| {
            let api = &page.api;
            (
                api.wpe_view_set_visible,
                api.wpe_view_map,
                api.wpe_view_get_toplevel,
                api.wpe_toplevel_resize,
                api.webkit_web_view_load_uri,
            )
        });
        let Some((visible, map, toplevel, resize, load)) = calls else {
            eprintln!("TN_UI_PAGE_GONE: the HUD's page is in use while it starts, so the game goes on without it");
            return Ok(());
        };
        visible(wpe, 1);
        map(wpe);
        resize(toplevel(wpe), width as c_int, height as c_int);
        load(
            view,
            CString::new(offscreen::PAGE).unwrap_or_default().as_ptr(),
        );
    }
    // WebKitGTK cannot take over from here: both libraries have types of the same names, and a process holds one set.
    glib::source::timeout_add_local_once(Duration::from_secs(10), || {
        if Page::with(|page| page.counter) == Some(0) {
            eprintln!(
                "TN_UI_WPE_NO_PICTURE: the page drew nothing in 10 s, so the game has no HUD yet. TN_UI_WPE=0 starts it with the WebKitGTK page."
            );
        }
    });
    println!("TN_UI_PAGE:{{\"engine\":\"wpe\",\"sandbox\":{sandbox}}}");
    glib::source::timeout_add_local(Duration::from_secs(1), || {
        Page::with(|page| page.report());
        glib::ControlFlow::Continue
    });
    main_loop.run();
    Page::with(|page| {
        // SAFETY: the view is live until the process ends.
        unsafe { (page.api.webkit_web_view_stop_loading)(page.view) }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_picture_that_is_refused_late_does_not_replace_a_newer_one() {
        let mut newest = 0;
        // The game refuses picture 2 after 3 was read through memory.
        let shown = [1, 3, 2, 4].map(|picture| super::is_newest(&mut newest, picture));
        assert_eq!(shown, [true, true, false, true]);
    }

    /// Runs the clock of a page that always animates for one second, with news every `news` ms. A picture takes 3 ms.
    fn answers(refresh_mhz: u32, news: Option<u64>) -> (usize, Vec<u64>) {
        use std::time::Duration;
        let ms = Duration::from_millis;
        let start = std::time::Instant::now();
        let mut clock = super::Clock::new(refresh_mhz);
        let (mut drawn_at, mut count, mut waiting_news, mut waits) = (3, 0, None, Vec::new());
        for at in 0..1000 {
            let now = start + ms(at);
            if at == drawn_at {
                clock.drawn(now);
            }
            if news.is_some_and(|news| at % news == news / 2) {
                clock.news(now);
                waiting_news.get_or_insert(at);
            }
            if clock.due.is_some_and(|due| due <= now) {
                clock.answered(now, false);
                (drawn_at, count) = (at + 3, count + 1);
                waits.extend(waiting_news.take().map(|since| at - since));
            }
        }
        (count, waits)
    }

    #[test]
    fn a_page_draws_news_at_once_and_keeps_its_rate() {
        // On its own 60 a second, and with news far more often than the page may draw no more than 67.
        assert!(
            (58..=61).contains(&answers(60_000, None).0),
            "{:?}",
            answers(60_000, None)
        );
        assert!(
            (64..=68).contains(&answers(60_000, Some(4)).0),
            "{:?}",
            answers(60_000, Some(4))
        );
        // A game at 60 frames a second: after the first few, each picture starts with the frame's news.
        let (count, waits) = answers(60_000, Some(17));
        assert!(
            (57..=61).contains(&count) && waits[5..].iter().all(|wait| *wait <= 1),
            "{count} {waits:?}"
        );
        // A key now and then: at most 7 ms, where the page's own clock took up to 15.
        let (_, waits) = answers(60_000, Some(149));
        assert!(waits.iter().all(|wait| *wait <= 7), "{waits:?}");
    }

    #[test]
    fn a_page_at_rest_draws_its_news_without_waiting_for_a_refresh() {
        let ms = std::time::Duration::from_millis;
        let start = std::time::Instant::now();
        let mut clock = super::Clock::new(60_000);
        // News each 170 ms. The page listens 3 ms after it, and until the beat that lets it draw.
        let (mut listens, mut drew, mut waits, mut beats) = (None, true, Vec::new(), 0);
        clock.drawn(start);
        for at in 0..2000 {
            let now = start + ms(at);
            if at % 170 == 100 {
                clock.news(now);
                listens = Some(at + 3);
            }
            if clock.due.is_some_and(|due| due <= now) {
                let quiet = !std::mem::take(&mut drew);
                clock.answered(now, quiet);
                clock.drawn(now);
                clock.repeat(now, quiet);
                beats += 1;
                if let Some(since) = listens.filter(|since| at >= *since) {
                    (listens, drew) = (None, true);
                    waits.push(at + 3 - since);
                }
            }
        }
        assert!(
            waits.len() == 12 && waits.iter().all(|wait| *wait <= 10),
            "{waits:?}"
        );
        assert!(beats <= 160, "{beats}"); // 120 in two seconds, and at most three more for each news
    }

    #[test]
    fn a_page_on_a_faster_screen_draws_as_often_as_the_screen_shows() {
        let (count, _) = answers(144_000, None);
        assert!((120..=146).contains(&count), "{count}"); // the test's clock has steps of 1 ms
        let (count, _) = answers(144_000, Some(7));
        assert!((130..=161).contains(&count), "{count}");
    }

    #[test]
    fn the_page_is_wpes_where_the_device_takes_its_pictures() {
        let cards = |drivers: &[&str]| {
            drivers
                .iter()
                .enumerate()
                .map(|(at, driver)| super::Card {
                    node: format!("/dev/dri/renderD{}", 128 + at),
                    driver: driver.to_string(),
                    id: (driver.len() as u32, 7),
                })
                .collect::<Vec<_>>()
        };
        let refusal =
            |flag, layouts: &[u64], drivers| super::refusal(flag, layouts, (0, 0), &cards(drivers));
        // A laptop with two cards: the page goes to the game's card, whichever that is.
        for (game, node) in [
            ((4, 7), "/dev/dri/renderD128"),
            ((6, 7), "/dev/dri/renderD129"),
        ] {
            let two = cards(&["i915", "nvidia"]);
            assert_eq!(super::node_of(game, &two), Some(node));
            assert_eq!(super::refusal(None, &[9, 0], game, &two), None);
        }
        assert_eq!(super::node_of((6, 7), &cards(&["nvidia", "nvidia"])), None);
        assert!(super::refusal(None, &[9, 0], (6, 7), &cards(&["nvidia", "nvidia"])).is_some());
        assert_eq!(refusal(None, &[9, 0], &["nvidia"]), None);
        assert_eq!(refusal(None, &[9, 0], &["i915"]), None);
        assert_eq!(refusal(None, &[9, 0], &["i915", "amdgpu"]), None);
        assert!(refusal(None, &[9, 0], &["i915", "nvidia"])
            .unwrap()
            .contains("two graphics cards"));
        assert!(refusal(None, &[9, 0], &["nvidia", "amdgpu"]).is_some());
        assert_eq!(refusal(Some("1"), &[9, 0], &["i915", "nvidia"]), None);
        assert!(refusal(None, &[], &["i915"]).is_some());
        assert!(refusal(Some("1"), &[], &["nvidia"]).is_some());
        assert_eq!(refusal(Some("1"), &[], &["i915"]), None);
        assert_eq!(refusal(Some("1"), &[], &[]), None);
        assert!(refusal(Some("0"), &[9, 0], &[]).is_some());
    }

    #[test]
    fn a_page_that_died_comes_back_until_it_dies_too_often() {
        let (start, mut revival) = (
            std::time::Instant::now(),
            super::offscreen::Revival::default(),
        );
        let mut at = |second| revival.next(start + std::time::Duration::from_secs(second));
        let page = Some(super::offscreen::PAGE);
        assert_eq!(
            [at(0), at(1), at(2), at(3), at(4)],
            [page, page, page, Some("about:blank"), None]
        );
        assert_eq!(
            at(100),
            page,
            "an hour of play may lose its page more than 3 times"
        );
    }

    #[test]
    fn the_page_gets_the_desktops_language_and_control_font() {
        for (locale, language) in [
            ("pt_BR.UTF-8", "pt-BR"),
            ("sr_RS@latin", "sr-RS"),
            ("de", "de"),
            ("C.UTF-8", "en-US"),
        ] {
            assert_eq!(super::page_language(locale), language);
        }
        let style = |font, dpi| super::control_style(font, dpi).unwrap();
        assert!(style("Noto Sans 10", 96 * 1024).ends_with("{font:13px \"Noto Sans\"}"));
        assert!(style("Noto Sans 10", 192 * 1024).ends_with("{font:26px \"Noto Sans\"}"));
    }

    #[test]
    fn a_system_without_the_sandbox_is_seen_before_wpe_starts() {
        assert!(!super::sandbox_starts("/nonexistent/bwrap"));
        assert!(!super::sandbox_starts("false"));
        // One that hangs.
        let hang = std::env::temp_dir().join(format!("tn-ui-hang-{}", std::process::id()));
        std::fs::write(&hang, "#!/bin/sh\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&hang, std::os::unix::fs::PermissionsExt::from_mode(0o755))
            .unwrap();
        let start = std::time::Instant::now();
        assert!(!super::sandbox_starts(hang.to_str().unwrap()));
        assert!(start.elapsed() < std::time::Duration::from_secs(5));
        std::fs::remove_file(hang).unwrap();
    }
}
