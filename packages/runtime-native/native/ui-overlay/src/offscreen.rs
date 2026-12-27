//! The Linux UI layer: a web view rendered offscreen, handed to the game as a texture.
//!
//! This replaces an X11 override-redirect top-level window blended by whatever compositing manager
//! happened to be running. Two defects came from that design and both are structural, not bugs:
//! nothing painted at all on a KDE Wayland session (the overlay window was mapped and empty), and
//! the web view was serviced only from the game loop, so it got about three turns in the thirty-eight
//! seconds a measured launch spent loading and its page finished mounting after the game had already
//! hidden its loading screen. See PRD-393.
//!
//! What is here instead:
//!
//! - **No window.** `GtkOffscreenWindow` plus a `WebKitWebView`, so nothing is mapped, nothing is
//!   blended by an external compositor, and the game's own swapchain carries every UI pixel.
//! - **Off the game loop.** GTK and WebKit are not thread-safe and must not run where JavaScript
//!   runs: that was measured, and pumping GTK between module evaluations broke rendering. So they
//!   own a thread, and the game loop never calls into either — it reads a mailbox.
//! - **A mailbox, not a queue.** At most one published frame is retained, latest wins, with a
//!   monotonic counter. The game either takes the newest frame or the one it already has.
//!
//! The frame the game gets is a cairo `ARGB32` surface read straight out of WebKit, which on a
//! little-endian host is `B,G,R,A` — premultiplied, because cairo's ARGB32 is. The composite side
//! uploads it as `BGRA8Unorm` and blends with `src = One`, which is what premultiplied means.
//!
//! **The page composites on the graphics card and hands its frames over in shared memory.** A
//! `GtkOffscreenWindow` cannot host a GL surface, and WebKit's older GL path aborts on one ("GDK is
//! not able to create a GL context"). Its DMA-BUF renderer forced to shared memory needs no GL in
//! this process: the web process draws with the card and the frame arrives as pixels. On the CPU a
//! full-screen menu with moving layers reached 3 to 6 pictures a second; on the card it reaches 60.
//! Where that path is off (`gpu_compositing`) the page rasterizes on the CPU, as before.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::cell::RefCell;
use std::time::{Duration, Instant};

use gtk::prelude::*;
use javascriptcore::ValueExt as _;
use webkit2gtk::{
    SettingsExt, SnapshotOptions, SnapshotRegion, URISchemeRequestExt, URISchemeResponseExt, UserContentManagerExt,
    WebContextExt, WebView, WebViewExt,
};

/// `TN_UI_OVERLAY_CAPTURE=snapshot` keeps the `get_snapshot` capture; anything else reads the
/// page's own compositor frames.
fn compositor_capture_enabled() -> bool {
    std::env::var("TN_UI_OVERLAY_CAPTURE").map_or(true, |value| value != "snapshot")
}

/// Whether the page composites on the graphics card. From WebKitGTK 2.54 (the version this was
/// measured on) the web process does so without a window and hands the frames over in shared memory;
/// `abi.rs` asks for that. A caller who turns WebKit's DMA-BUF renderer off gets the CPU path.
fn gpu_compositing() -> bool {
    std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").map_or(true, |value| value == "0")
        // SAFETY: two getters of the loaded library, no state.
        && unsafe { (webkit2gtk::ffi::webkit_get_major_version(), webkit2gtk::ffi::webkit_get_minor_version()) } >= (2, 54)
}

/// WebKitGTK 2.54 paints a composited `::before` or `::after` at `z-index:-1`, that has only a border
/// image, behind its parent's own background: a button's animated glow was gone until a hover. An
/// outline nobody sees keeps the order. A page's own outline still wins over this user style.
pub const LAYER_ORDER_STYLE: &str = "*::before,*::after{outline:1px solid transparent}";

/// The private script-message channel the page reports keyboard focus on.
///
/// Not part of the bridge contract: `@threenative/core/ui-bridge` knows nothing about it and must
/// not, because it is a fact about this host (there is no window, so nothing else can tell the host
/// where a key should go) rather than something the game or the page is asked to implement.
const KEY_FOCUS_CHANNEL: &str = "tnKeyFocus";

/// How long after a change to ask for the next snapshot.
///
/// The page's own rAF runs at 60 Hz, so anything shorter than this re-rasterizes the same pixels.
const BUSY_INTERVAL: Duration = Duration::from_millis(16);
/// How long the page must show nothing new before the poll slows to this, and what it slows to.
///
/// One number, two jobs, on purpose: it is the quiet time that counts as "the page has stopped" and
/// the interval an idle page is then polled at. Two constants here would let the poll drift slower
/// than the threshold that asks for it.
///
/// The slow poll is what makes this affordable at all: a HUD that has not changed costs a CPU raster
/// of the whole page and a full-frame comparison per poll, so polling it at the page's own frame rate
/// spends a core re-drawing the same pixels, and at 250 ms it is noise.
const IDLE_INTERVAL: Duration = Duration::from_millis(250);
/// How often the web thread looks for work from the game. This is the ceiling on pointer latency.
const SERVICE_INTERVAL: Duration = Duration::from_millis(8);

/// The compositor capture's coverage plate: a full-viewport, near-invisible layer (alpha 1/255).
///
/// WebKitGTK's compositor hands the host a buffer that holds only the region it repainted, and zero
/// everywhere else, while GTK reports the whole surface as damaged. The plate makes the difference
/// readable: every pixel WebKit repaints is non-zero, a cleared one too, so a zero word means "not
/// repainted, keep the pixel from before". It overhangs the surface by 1 px so that its moved copy
/// still covers pixel (0,0), sits over everything and takes no input.
///
/// It stands still. Moving it repaints the whole page on the CPU, 130 to 280 ms for a full-screen
/// menu at 1920x1080, and it was moved for every capture: a hover showed seconds late.
/// `COMPOSITOR_NUDGE` moves it once, when there is no picture to keep pixels from. An attribute
/// rather than a class or a custom property, because a page that rewrites `className` drops a class
/// and a custom property on the root repaints nothing.
const COMPOSITOR_STYLE: &str = "html::before{content:'';position:fixed;inset:-1px;pointer-events:none;\
background:rgba(0,0,0,.004);z-index:2147483647}\
html[data-tn-fx]::before{transform:translateX(.01px)}";

/// Moves the coverage plate, so the next compositor frame covers the whole surface.
const COMPOSITOR_NUDGE: &str = "document.documentElement.toggleAttribute('data-tn-fx')";

/// What the coverage layer leaves on a pixel nothing else touched: premultiplied BGRA, alpha 1.
const COVERAGE_PIXEL: u32 = 0x0100_0000;

/// How long a request for a complete frame may wait before it counts as missed. A full-screen page
/// takes up to 300 ms to paint on a free core, and the first one paints while the game loads.
const COMPOSITOR_TIMEOUT: Duration = Duration::from_secs(1);

/// Consecutive missed captures after which the overlay goes back to `get_snapshot` for good.
const COMPOSITOR_MISS_LIMIT: u32 = 3;
/// A game slower than this is not paced: its next frame is too far off to aim a capture at.
const PACE_CEILING: Duration = Duration::from_millis(100);
/// How early a paced capture starts, so a service tick that lands late still delivers in time.
const PACE_MARGIN: Duration = Duration::from_millis(8);

/// Attach waits this long for the web thread to say whether it came up.
const READY_TIMEOUT: Duration = Duration::from_secs(20);

/// A rectangle of the picture in pixels.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// Which 64 x 64 tiles of a picture changed. A HUD changes a few small places far from each other, so
/// one rectangle around them would be the whole screen.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Tiles {
    columns: usize,
    rows: usize,
    set: Vec<bool>,
}

impl Tiles {
    const SIDE: usize = 64;

    fn new(width: usize, height: usize, set: bool) -> Self {
        let (columns, rows) = (width.div_ceil(Self::SIDE), height.div_ceil(Self::SIDE));
        Self { columns, rows, set: vec![set; columns * rows] }
    }

    fn any(&self) -> bool {
        self.set.contains(&true)
    }

    fn add(&mut self, other: &Self) {
        debug_assert_eq!((self.columns, self.rows), (other.columns, other.rows));
        for (tile, more) in self.set.iter_mut().zip(&other.set) {
            *tile |= more;
        }
    }

    /// The changed tiles as rectangles inside `width` x `height`: neighbors in a row of tiles are one.
    fn rects(&self, width: usize, height: usize) -> Vec<Rect> {
        let mut rects = Vec::new();
        for (row, tiles) in self.set.chunks_exact(self.columns.max(1)).enumerate() {
            let mut column = 0;
            while let Some(start) = tiles[column..].iter().position(|set| *set).map(|at| at + column) {
                column = tiles[start..].iter().position(|set| !*set).map_or(self.columns, |at| at + start);
                let (x, y) = (start * Self::SIDE, row * Self::SIDE);
                rects.push(Rect {
                    x: x as u32,
                    y: y as u32,
                    width: ((column * Self::SIDE).min(width) - x) as u32,
                    height: ((y + Self::SIDE).min(height) - y) as u32,
                });
            }
        }
        rects
    }
}

/// One completed web-view frame, shared between the web thread and the game thread.
///
/// The pixels are behind an `Arc` so publishing never copies: the web thread compares the buffer it
/// just wrote against the one it published last, and hands the same allocation to the mailbox.
struct Frame {
    pixels: Arc<Vec<u8>>,
    width: u32,
    height: u32,
    stride: u32,
    counter: u64,
    /// What changed since the frame `base`, so the game copies only that to the graphics card.
    dirty: Tiles,
    base: u64,
    published_at: Instant,
}

/// The newest frame, and the buffer the game is already looking at.
///
/// Latest wins: a game loop that stalls for two seconds finds one frame when it comes back, not a
/// hundred and twenty of them, and the counter says how many the web view actually produced.
#[derive(Default)]
struct MailboxState {
    pending: Option<Frame>,
    published: u64,
}

/// The origin the game thread's frame times are measured from, so they fit in an atomic.
static EPOCH: std::sync::LazyLock<Instant> = std::sync::LazyLock::new(Instant::now);

#[derive(Default)]
pub struct Mailbox {
    state: Mutex<MailboxState>,
    held: Mutex<(Option<Frame>, Vec<Rect>)>,
    /// When the game last took a frame, and how long its frames take (moving average), in
    /// microseconds since `EPOCH`. Zero until the game has taken two. The web thread paces its
    /// captures against these: a frame it makes sooner than the game takes one is overwritten
    /// before anyone sees it.
    last_acquire_us: AtomicU64,
    frame_us: AtomicU64,
    counter: AtomicU64,
    /// Distinct frames the game took, and how old the last one was when it took it.
    taken: AtomicU64,
    age_us: AtomicU64,
}

/// What the game thread is told about the frame it is currently holding.
///
/// `pixels` stays valid until the next `acquire`, which is the whole contract: the game uses it
/// inside one frame and asks again next frame.
pub struct FrameView {
    pub pixels: *const u8,
    pub length: usize,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub counter: u64,
    /// What changed since the frame `base`. It lives as long as `pixels`.
    pub dirty: *const Rect,
    pub dirty_count: usize,
    pub base: u64,
}

impl Mailbox {
    /// `dirty` is what changed since the frame published before this one.
    fn publish(&self, pixels: Arc<Vec<u8>>, width: u32, height: u32, stride: u32, mut dirty: Tiles) {
        let mut state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        // A frame the game never took leaves its own change to this one.
        let base = match state.pending.take() {
            Some(missed) => {
                if (missed.width, missed.height) == (width, height) {
                    dirty.add(&missed.dirty);
                }
                missed.base
            }
            None => state.published,
        };
        state.published += 1;
        state.pending = Some(Frame {
            pixels,
            width,
            height,
            stride,
            counter: state.published,
            dirty,
            base,
            published_at: Instant::now(),
        });
        self.counter.store(state.published, Ordering::Release);
    }

    /// How many frames the web view has published. Monotonic for the life of the overlay.
    pub fn published(&self) -> u64 {
        self.counter.load(Ordering::Acquire)
    }

    /// Pictures published, pictures the game took, and how old the last one was then, in microseconds.
    pub fn counts(&self) -> (u64, u64, u64) {
        (self.published(), self.taken.load(Ordering::Relaxed), self.age_us.load(Ordering::Relaxed))
    }

    /// Time since the game last took a frame, and how long its frames take.
    fn game_pacing(&self) -> (Duration, Duration) {
        let last = self.last_acquire_us.load(Ordering::Relaxed);
        let since = EPOCH.elapsed().as_micros() as u64;
        (
            Duration::from_micros(since.saturating_sub(last)),
            Duration::from_micros(self.frame_us.load(Ordering::Relaxed)),
        )
    }

    /// Give the game the newest frame, keeping it when nothing newer has arrived.
    ///
    /// Returns `None` only before the page's first paint. Called once per frame by the game thread.
    pub fn acquire(&self) -> Option<FrameView> {
        let now = EPOCH.elapsed().as_micros() as u64;
        let last = self.last_acquire_us.swap(now, Ordering::Relaxed);
        if last != 0 {
            let gap = now - last;
            let average = self.frame_us.load(Ordering::Relaxed);
            let average = if average == 0 { gap } else { (average * 7 + gap) / 8 };
            self.frame_us.store(average, Ordering::Relaxed);
        }
        let mut held = self.held.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(pending) = self
            .state
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .pending
            .take()
        {
            self.taken.fetch_add(1, Ordering::Relaxed);
            self.age_us.store(pending.published_at.elapsed().as_micros() as u64, Ordering::Relaxed);
            held.1 = pending.dirty.rects(pending.width as usize, pending.height as usize);
            held.0 = Some(pending);
        }
        held.0.as_ref().map(|frame| FrameView {
            pixels: frame.pixels.as_ptr(),
            length: frame.pixels.len(),
            width: frame.width,
            height: frame.height,
            stride: frame.stride,
            counter: frame.counter,
            dirty: held.1.as_ptr(),
            dirty_count: held.1.len(),
            base: frame.base,
        })
    }

    /// Drop the retained frame. Detach only; the game does not release between frames.
    pub fn release(&self) {
        self.held.lock().unwrap_or_else(|error| error.into_inner()).0 = None;
    }
}

/// One request from the game thread to the web thread.
pub enum Command {
    /// Tear the web view down and leave the main loop. The game thread joins after sending it.
    Stop,
    /// The game window changed size, in pixels.
    Resize { width: u32, height: u32 },
    /// Deliver one JSON frame to the page.
    Post(String),
    /// Dispatch one synthetic DOM pointer event.
    Pointer {
        kind: String,
        nx: f32,
        ny: f32,
        buttons: i32,
        pointer_id: i32,
    },
    /// Preserve the original X11 key event for GDK's keyboard-layout/IME handling.
    Key { keycode: u32, modifiers: u32, group: u32, time: u32, down: bool },
}

/// Everything the two threads share.
#[derive(Default)]
pub struct Shared {
    pub frames: Mailbox,
    /// The pictures of a WPE page, which stay on the graphics card.
    pub pictures: crate::wpe::SharedFrames,
    commands: Mutex<VecDeque<Command>>,
    inbound: Mutex<Vec<String>>,
    /// Set when the web thread could not start at all, so attach can report it rather than hang.
    pub failed: AtomicBool,
    /// Whether the page holds the keyboard: a focused input, textarea, select or the open list.
    /// Reported by the page on every focus change, read by the game loop before it forwards a key.
    keyboard_captured: AtomicBool,
    /// How often the game asked for messages and had them all: at least once in each of its frames.
    asked: AtomicU64,
    /// The web thread already has a wake for the commands in the queue.
    woken: AtomicBool,
}

thread_local! {
    /// The web thread's driver, for a wake from another thread.
    static DRIVER: RefCell<std::rc::Weak<RefCell<Driver>>> = const { RefCell::new(std::rc::Weak::new()) };
    /// The page committed a frame that the driver has not read yet.
    static FRAME_WAITS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

impl Shared {
    /// Queue a command, and wake the web thread for it. Its timer alone let a state of the game wait up
    /// to `SERVICE_INTERVAL` before the page heard of it, half a picture at 60 Hz.
    pub fn send(self: &Arc<Self>, command: Command) {
        if matches!(command, Command::Post(_)) {
            crate::wpe::POSTED.fetch_add(1, Ordering::Release);
        }
        self.push_command(command);
        if self.woken.swap(true, Ordering::AcqRel) {
            return;
        }
        let shared = Arc::clone(self);
        gtk::glib::source::idle_add_full(gtk::glib::Priority::DEFAULT, move || {
            shared.woken.store(false, Ordering::Release);
            let driver = DRIVER.with(|driver| driver.borrow().upgrade());
            match driver {
                Some(driver) => Driver::service(&driver),
                None => crate::wpe::service(),
            }
            gtk::glib::ControlFlow::Break
        });
    }

    fn push_command(&self, command: Command) {
        let mut queue = self
            .commands
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        // A move that lands while an earlier move is still waiting replaces it: the page only needs
        // the newest position, and a 1000 Hz mouse would otherwise queue an evaluation per sample
        // against the snapshot work on the same thread. Only the command at the back is collapsed,
        // so a press, release, resize or post queued after a move keeps that move in front of it and
        // order is preserved; a move queued after one of those starts a new pending move.
        let replace_back = matches!(&command, Command::Pointer { kind, .. } if kind == "pointermove")
            && matches!(queue.back(), Some(Command::Pointer { kind, .. }) if kind == "pointermove");
        if replace_back {
            *queue.back_mut().expect("back() was Some") = command;
        } else {
            queue.push_back(command);
        }
    }

    pub(crate) fn take_command(&self) -> Option<Command> {
        self.commands
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .pop_front()
    }

    /// Called on the web thread with one frame the page sent.
    pub fn push_inbound(&self, frame: String) {
        self.inbound
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push(frame);
    }

    /// Called on the web thread with the page's answer to "do you hold the keyboard".
    pub(crate) fn set_keyboard_captured(&self, captured: bool) {
        self.keyboard_captured.store(captured, Ordering::Release);
    }

    /// The page's process is gone. The keys and presses are the game's again until the next page asks for them.
    pub(crate) fn page_is_gone(&self) {
        self.set_keyboard_captured(false);
        self.push_inbound(r#"{"type":"tn:hit-regions","regions":[]}"#.to_string());
    }

    /// Whether the page holds the keyboard. Called on the game thread.
    pub fn keyboard_captured(&self) -> bool {
        self.keyboard_captured.load(Ordering::Acquire)
    }

    /// Pop the oldest frame the page sent. Called on the game thread.
    pub fn take_inbound(&self) -> Option<String> {
        let mut queue = self.inbound.lock().unwrap_or_else(|error| error.into_inner());
        if queue.is_empty() {
            self.asked.fetch_add(1, Ordering::Release);
            return None;
        }
        Some(queue.remove(0))
    }

    /// Runs `then` on the web thread when the game still runs a moment after its page's process died. A signal to the
    /// whole process group ends that process first, and the player is about to quit: it asks for no more messages,
    /// however long it takes to close.
    pub(crate) fn when_the_game_goes_on(self: &Arc<Self>, then: impl FnOnce() + 'static) {
        let (shared, mut then) = (Arc::clone(self), Some(then));
        let asked = shared.asked.load(Ordering::Acquire);
        gtk::glib::timeout_add_local(Duration::from_millis(300), move || {
            if shared.asked.load(Ordering::Acquire) - asked < 3 {
                return gtk::glib::ControlFlow::Continue;
            }
            if let Some(then) = then.take() {
                then();
            }
            gtk::glib::ControlFlow::Break
        });
    }
}

/// The page that a player with a HUD shows, and the empty one that takes a dead HUD off the screen.
pub(crate) const PAGE: &str = "threenative://localhost/index.html";
const NO_PAGE: &str = "about:blank";

/// What to load after the page's process died. A page that dies at once each time must not hold a core for ever.
#[derive(Default)]
pub(crate) struct Revival {
    died: Vec<Instant>,
}

impl Revival {
    /// The page again, up to 3 times a minute. Then the empty page, once.
    pub(crate) fn next(&mut self, now: Instant) -> Option<&'static str> {
        self.died.retain(|at| now.duration_since(*at) < Duration::from_secs(60));
        self.died.push(now);
        match self.died.len() {
            1..=3 => Some(PAGE),
            4 => {
                eprintln!("TN_UI_PAGE_GONE: the HUD's page died 4 times in a minute, so the game goes on without it");
                Some(NO_PAGE)
            }
            _ => None,
        }
    }
}

/// The attached overlay: the web thread, and what the game talks to.
pub struct Overlay {
    pub shared: Arc<Shared>,
    /// Says that the web thread has closed the page.
    closed: Option<Receiver<()>>,
}

impl Overlay {
    pub fn detach(&mut self) {
        self.shared.send(Command::Stop);
        self.shared.frames.release();
        if let Some(closed) = self.closed.take() {
            // The web thread sees `Stop` at once. Waited for, because a wrecked web view outliving
            // its window is worse than a short wait at shutdown.
            // A page that is still on its way up answers late, and a plugin that hangs never lets it.
            let _ = closed.recv_timeout(READY_TIMEOUT);
        }
    }
}

impl Drop for Overlay {
    fn drop(&mut self) {
        self.detach();
    }
}

/// Start the web view on its own thread, and wait until it is known which page can come up. The page itself comes
/// later: the first start on a PC lets GStreamer read every plugin, for seconds, and the game does not wait for that.
pub fn spawn(ui_root: PathBuf, width: u32, height: u32) -> Result<Overlay, ()> {
    let shared = Arc::new(Shared::default());
    let (ready_tx, ready_rx) = channel::<bool>();
    let thread_shared = Arc::clone(&shared);
    let (closing, closed) = channel();
    let thread = std::thread::Builder::new()
        .name("tn-ui-web".to_string())
        .spawn(move || {
            if !web_thread(ui_root, width, height, thread_shared, ready_tx) {
                return;
            }
            let _ = closing.send(());
            // WebKit can deadlock when the thread of its run loop exits: a message that arrives then
            // takes the same two locks in the other order, and the game never quit. GTK runs on one
            // thread for the life of a process, so this one sleeps until the process ends.
            loop {
                std::thread::park();
            }
        })
        .map_err(|_| ())?;
    match ready_rx.recv_timeout(READY_TIMEOUT) {
        Ok(true) => Ok(Overlay {
            shared,
            closed: Some(closed),
        }),
        Ok(false) | Err(_) => {
            cancel_startup(&shared, thread);
            Err(())
        }
    }
}

fn cancel_startup(shared: &Shared, thread: std::thread::JoinHandle<()>) {
    shared.failed.store(true, Ordering::Release);
    shared.push_command(Command::Stop);
    // A timed-out platform call may still be blocked. Keep its owned state alive on that thread
    // until it can observe cancellation; joining here would turn a timeout into an unbounded wait.
    if thread.is_finished() {
        let _ = thread.join();
    }
}

/// The web thread: GDK init, one web view, one main loop, and nothing else ever touches it.
/// Answers whether GTK started here.
fn web_thread(
    ui_root: PathBuf,
    width: u32,
    height: u32,
    shared: Arc<Shared>,
    ready: Sender<bool>,
) -> bool {
    let (why, repair) = match crate::wpe::refused() {
        Some(why) => (why.to_string(), ""),
        None => match crate::wpe::web_thread(ui_root.clone(), width, height, Arc::clone(&shared), &ready) {
            Ok(()) => return true,
            Err(why) => (why, " WPE WebKit 2.54 or later repairs it. Arch: pacman -S wpewebkit. Debian 14 or later: apt install libwpewebkit-2.0-1 bubblewrap xdg-dbus-proxy. Debian 13, Ubuntu 24.04 and Fedora have no such version."),
        },
    };
    // The player set this for a WPE page (v8_main.cpp). Here it only costs a film 20 % of a core more. A value from
    // outside stays. Other threads run by now, but a removal moves entries in place, unlike a new one.
    const FILM: &str = "WEBKIT_GST_DISABLE_GL_SINK";
    let outside = std::fs::read("/proc/self/environ").unwrap_or_default();
    if !outside.split(|byte| *byte == 0).any(|entry| entry.starts_with(FILM.as_bytes())) {
        std::env::remove_var(FILM);
    }
    if why != "TN_UI_WPE=0" {
        eprintln!("Warning: TN_UI_PAGE_SLOW: the HUD runs on the slower WebKitGTK page: {why}.{repair}");
    }
    println!("TN_UI_PAGE:{{\"engine\":\"webkitgtk\",\"why\":{why:?}}}");
    let installed = crate::lazy::load("soup_", c"libsoup-3.0.so.0")
        .and_then(|()| crate::lazy::load("webkit_", c"libwebkit2gtk-4.1.so.0"))
        .and_then(|()| crate::lazy::load("jsc_", c"libjavascriptcoregtk-4.1.so.0"));
    if let Err(missing) = &installed {
        eprintln!("TN_UI_NO_PAGE: the game has no menus and no HUD here: {missing}.");
    }
    if installed.is_err() || gtk::init().is_err() {
        shared.failed.store(true, Ordering::Release);
        let _ = ready.send(false);
        return false;
    }
    // A replay pins `prefers-reduced-motion` for the page. WebKitGTK answers it from GTK's
    // `gtk-enable-animations`, which otherwise follows the desktop: 0 is no preference, 1 is reduce.
    if let (Ok(pin), Some(settings)) = (
        std::env::var("TN_UI_REDUCED_MOTION"),
        gtk::Settings::default(),
    ) {
        settings.set_gtk_enable_animations(pin != "1");
    }
    if shared.failed.load(Ordering::Acquire) {
        return true;
    }

    // From here on nothing falls back, so the game goes on. See `spawn`.
    if ready.send(true).is_err() {
        return true;
    }

    let context = webkit2gtk::WebContext::new();
    // A custom protocol, not `file://` — the desktop counterpart of Android's
    // `WebViewAssetLoader`, and what gives the page a real origin so `fetch`, module imports and
    // same-origin rules behave as they do on the web build.
    let root = ui_root.clone();
    context.register_uri_scheme("threenative", move |request| {
        serve(&root, request);
    });

    let content_manager = webkit2gtk::UserContentManager::new();
    content_manager.register_script_message_handler("tnHost");
    let inbound = Arc::clone(&shared);
    content_manager.connect_script_message_received(Some("tnHost"), move |_, result| {
        // The page's outbound half is `window.webkit.messageHandlers.tnHost.postMessage(frame)`,
        // which `@threenative/core/ui-bridge` already discovers on its own. No shim is injected.
        if let Some(value) = result.js_value() {
            if value.is_string() {
                inbound.push_inbound(value.to_str().to_string());
            }
        }
    });

    // The page's answer to "do you hold the keyboard". Private to this host: the page reports it,
    // the game loop reads it, and nothing else sees it. It is what lets the host forward keys to a
    // focused control and leave every other key to the game.
    content_manager.register_script_message_handler(KEY_FOCUS_CHANNEL);
    let focus_shared = Arc::clone(&shared);
    content_manager.connect_script_message_received(Some(KEY_FOCUS_CHANNEL), move |_, result| {
        if let Some(value) = result.js_value() {
            if value.is_string() {
                focus_shared.set_keyboard_captured(value.to_str().as_str() == "1");
            }
        }
    });

    // See `NATIVE_SELECT_SCRIPT`: a `<select>`'s list, which this host cannot otherwise provide.
    content_manager.add_script(&webkit2gtk::UserScript::new(
        NATIVE_SELECT_SCRIPT,
        webkit2gtk::UserContentInjectedFrames::TopFrame,
        webkit2gtk::UserScriptInjectionTime::Start,
        &[],
        &[],
    ));

    if gpu_compositing() {
        content_manager.add_style_sheet(&webkit2gtk::UserStyleSheet::new(
            LAYER_ORDER_STYLE,
            webkit2gtk::UserContentInjectedFrames::AllFrames,
            webkit2gtk::UserStyleLevel::User,
            &[],
            &[],
        ));
    }

    let compositor = compositor_capture_enabled();
    if compositor {
        content_manager.add_style_sheet(&webkit2gtk::UserStyleSheet::new(
            COMPOSITOR_STYLE,
            webkit2gtk::UserContentInjectedFrames::TopFrame,
            webkit2gtk::UserStyleLevel::User,
            &[],
            &[],
        ));
    }

    let settings = webkit2gtk::Settings::new();
    // See the module comment.
    settings.set_hardware_acceleration_policy(if gpu_compositing() {
        webkit2gtk::HardwareAccelerationPolicy::Always
    } else {
        webkit2gtk::HardwareAccelerationPolicy::Never
    });

    // The page is the player's own program, so its sound waits for no gesture, as wry's own views do.
    let policies = webkit2gtk::WebsitePolicies::builder()
        .autoplay(webkit2gtk::AutoplayPolicy::Allow)
        .build();

    let view = webkit2gtk::WebView::builder()
        .web_context(&context)
        .website_policies(&policies)
        .user_content_manager(&content_manager)
        .settings(&settings)
        .build();
    // The page already forces `html, body` transparent; this is the same statement one layer down,
    // so nothing the page forgets to style arrives as an opaque plate over the world.
    view.set_background_color(&gtk::gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));

    // Without an audio sink the web process aborts on the first media element it loads, so such a
    // system keeps WebKit's media switched off by leaving the view out of any on-screen window, and
    // the page is told: `play()` rejects, as a browser's does for a film it cannot decode.
    let media = gstreamer_has(c"autoaudiosink");
    if !media {
        eprintln!("{MEDIA_UNAVAILABLE}");
        content_manager.add_script(&webkit2gtk::UserScript::new(
            "HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('no media backend', 'NotSupportedError'));",
            webkit2gtk::UserContentInjectedFrames::AllFrames,
            webkit2gtk::UserScriptInjectionTime::Start,
            &[],
            &[],
        ));
    }
    let window = gtk::OffscreenWindow::new();
    window.set_size_request(width as i32, height as i32);
    if media {
        enter_window_unseen(&view, &window);
    } else {
        window.add(&view);
    }
    window.show_all();

    let driver = Rc::new(RefCell::new(Driver::new(
        Arc::clone(&shared),
        view.clone(),
        window.clone(),
        width,
        height,
        compositor,
    )));

    DRIVER.with(|slot| *slot.borrow_mut() = Rc::downgrade(&driver));

    if compositor {
        read_frames_as_committed(&window);
    }

    let loaded = Rc::clone(&driver);
    let loaded_handler = view.connect_load_changed(move |_, event| {
        if event == webkit2gtk::LoadEvent::Finished {
            loaded.borrow_mut().loaded();
        }
    });

    // One timer, not two: it drains the game's requests and then decides whether a snapshot is due.
    // Two sources would let a `Post` and a snapshot land in an order neither of them chose.
    let serviced = Rc::clone(&driver);
    let service = gtk::glib::timeout_add_local(SERVICE_INTERVAL, move || {
        Driver::service(&serviced);
        gtk::glib::ControlFlow::Continue
    });

    let (gone, revival) = (Arc::clone(&shared), Rc::new(RefCell::new(Revival::default())));
    view.connect_web_process_terminated(move |view, reason| {
        gone.page_is_gone();
        let (view, revival) = (view.downgrade(), Rc::clone(&revival));
        gone.when_the_game_goes_on(move || {
            eprintln!("TN_UI_PAGE_DIED: {reason:?}");
            let next = revival.borrow_mut().next(Instant::now());
            if let (Some(view), Some(uri)) = (view.upgrade(), next) {
                view.load_uri(uri);
            }
        });
    });
    view.load_uri(PAGE);

    let main_loop = gtk::glib::MainLoop::new(None, false);
    {
        let mut borrowed = driver.borrow_mut();
        borrowed.main_loop = Some(main_loop.clone());
    }
    if !shared.failed.load(Ordering::Acquire) {
        main_loop.run();
    }
    service.remove();
    view.disconnect(loaded_handler);
    view.stop_loading();
    window.remove(&view);
    // No service or load callback can query this window after destruction. Detaching the view
    // first leaves any outstanding snapshot callback with a live view of its own.
    unsafe { window.destroy() };
    true
}

/// Reads each frame of the page as soon as WebKit commits it.
///
/// GDK paints an offscreen window on a 60 Hz clock of its own, out of step with the page's: a frame
/// waited 10 ms on average and up to 17 ms for it, and a faster page lost frames. The driver draws the
/// view itself, so GDK is told to paint nothing, and its notice of the change starts the read.
fn read_frames_as_committed(window: &gtk::OffscreenWindow) {
    use gtk::glib::translate::ToGlibPtr;
    unsafe extern "C" fn committed(_: *mut gtk::gdk::ffi::GdkWindow, _: *mut gtk::cairo::ffi::cairo_region_t) {
        if FRAME_WAITS.replace(true) {
            return;
        }
        gtk::glib::source::idle_add_local_full(gtk::glib::Priority::HIGH_IDLE, || {
            FRAME_WAITS.set(false);
            if let Some(driver) = DRIVER.with(|driver| driver.borrow().upgrade()) {
                driver.borrow_mut().committed();
            }
            gtk::glib::ControlFlow::Break
        });
    }
    let window = window.window().expect("a shown window has a GDK window");
    // SAFETY: a live window of this thread, and a handler that only queues work for the same thread.
    unsafe { gtk::gdk::ffi::gdk_window_set_invalidate_handler(window.to_glib_none().0, Some(committed)) };
    window.freeze_updates();
}

pub(crate) const MEDIA_UNAVAILABLE: &str = "TN_UI_MEDIA_UNAVAILABLE: the page's video and audio do not play: GStreamer has no autoaudiosink. \
     Install gst-plugins-good and gst-plugins-base (Debian: gstreamer1.0-plugins-good, -base).";

/// Whether GStreamer, which WebKitGTK plays media with and has already linked, has `element`.
pub(crate) fn gstreamer_has(element: &std::ffi::CStr) -> bool {
    use std::ffi::{c_char, c_int, c_void};
    extern "C" {
        fn dlopen(file: *const c_char, mode: c_int) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    type Init = unsafe extern "C" fn(*mut c_int, *mut c_void, *mut c_void) -> c_int;
    type Find = unsafe extern "C" fn(*const c_char) -> *mut c_void;
    const RTLD_NOW: c_int = 2;
    // SAFETY: the two symbols have these signatures in GStreamer 1.x; the factory reference that a
    // hit returns is kept for the life of the process.
    unsafe {
        let library = dlopen(c"libgstreamer-1.0.so.0".as_ptr(), RTLD_NOW);
        if library.is_null() {
            return false;
        }
        let init = dlsym(library, c"gst_init_check".as_ptr());
        let find = dlsym(library, c"gst_element_factory_find".as_ptr());
        if init.is_null() || find.is_null() {
            return false;
        }
        let init: Init = std::mem::transmute(init);
        let find: Find = std::mem::transmute(find);
        init(std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) != 0
            && !find(element.as_ptr()).is_null()
    }
}

/// WebKitGTK loads no media element of a view that is in no on-screen window, and it takes a
/// `GtkOffscreenWindow` for none: a `<video>` or `<audio>` waits for ever and a `MediaSource` never
/// opens. So the view first enters a window that is never shown, which WebKit counts, and leaves it
/// without being told: the class's `hierarchy_changed` is taken away for that move.
fn enter_window_unseen(view: &WebView, window: &gtk::OffscreenWindow) {
    use gtk::glib::translate::ToGlibPtr;
    let unseen = gtk::Window::new(gtk::WindowType::Toplevel);
    // Realized and never mapped: WebKit asks its GdkWindow where it is.
    unseen.realize();
    unseen.add(view);
    // WebKit queries the monitor when the view realizes. Give it a real GdkWindow
    // first and preserve that window across the move to the offscreen container.
    view.realize();
    window.realize();
    let widget: *mut gtk::ffi::GtkWidget = view.upcast_ref::<gtk::Widget>().to_glib_none().0;
    // SAFETY: a live widget's first field is its class, a `GtkWidgetClass`; only this thread runs GTK.
    unsafe {
        let class = (*widget.cast::<gtk::glib::gobject_ffi::GTypeInstance>())
            .g_class
            .cast::<gtk::ffi::GtkWidgetClass>();
        let notice = (*class).hierarchy_changed.take();
        gtk::ffi::gtk_widget_reparent(widget, window.upcast_ref::<gtk::Widget>().to_glib_none().0);
        (*class).hierarchy_changed = notice;
    }
    // An outstanding snapshot can keep the view alive after the main loop exits.
    view.add_weak_ref_notify_local(move || unsafe { unseen.destroy() });
}

/// Answer one `threenative://` request out of the staged UI directory.
/// A file of the staged UI, as the page asked for it.
pub(crate) struct StagedFile {
    pub body: Vec<u8>,
    pub content_type: &'static str,
    /// Set when `body` is a part of the file.
    pub content_range: Option<String>,
}

pub(crate) fn staged_file(root: &Path, path: &str, range: Option<&str>) -> Option<StagedFile> {
    let relative = path.trim_start_matches('/');
    let relative = if relative.is_empty() {
        "index.html"
    } else {
        relative
    };
    // Refuse to leave the staged UI directory. The page is local, but it is still the least trusted
    // thing in the process.
    let target = root.join(relative);
    let inside = target
        .canonicalize()
        .ok()
        .zip(root.canonicalize().ok())
        .is_some_and(|(file, root)| file.starts_with(root));
    if !inside {
        return None;
    }
    let mut body = std::fs::read(&target).ok()?;
    // WebKit's media source asks for byte ranges, and takes a whole file answered to one
    // for an error: a page's `<audio src>` then never plays.
    let total = body.len() as u64;
    let range = range.and_then(|value| byte_range(value, total));
    if let Some((first, last)) = range {
        body.truncate(last as usize + 1);
        body.drain(..first as usize);
    }
    Some(StagedFile {
        body,
        content_type: content_type(relative),
        content_range: range.map(|(first, last)| format!("bytes {first}-{last}/{total}")),
    })
}

fn serve(root: &Path, request: &webkit2gtk::URISchemeRequest) {
    let path = request.path().map(|value| value.to_string()).unwrap_or_default();
    let range = request.http_headers().and_then(|headers| headers.one("Range"));
    match staged_file(root, &path, range.as_deref()) {
        Some(file) => {
            let body = gtk::glib::Bytes::from_owned(file.body);
            let length = body.len() as i64;
            let stream = gtk::gio::MemoryInputStream::from_bytes(&body);
            let response = webkit2gtk::URISchemeResponse::new(&stream, length);
            response.set_content_type(file.content_type);
            let headers = soup::MessageHeaders::new(soup::MessageHeadersType::Response);
            headers.append("Accept-Ranges", "bytes");
            match &file.content_range {
                Some(range) => {
                    headers.append("Content-Range", range);
                    response.set_status(206, Some("Partial Content"));
                }
                None => response.set_status(200, Some("OK")),
            }
            response.set_http_headers(headers);
            request.finish_with_response(&response);
        }
        None => {
            let mut error = gtk::glib::Error::new(
                gtk::gio::IOErrorEnum::NotFound,
                &format!("threenative://{path} is not in the staged UI"),
            );
            request.finish_error(&mut error);
        }
    }
}

/// The first and last byte that a `Range: bytes=…` header asks of `total` bytes: one range, open at
/// either end. Anything else is answered with the whole file.
fn byte_range(header: &str, total: u64) -> Option<(u64, u64)> {
    let (first, last) = header.strip_prefix("bytes=")?.split_once('-')?;
    let end = total.checked_sub(1)?;
    let (first, last) = if first.is_empty() {
        (total.saturating_sub(last.parse().ok()?), end)
    } else if last.is_empty() {
        (first.parse().ok()?, end)
    } else {
        (first.parse().ok()?, last.parse::<u64>().ok()?.min(end))
    };
    (first <= last).then_some((first, last))
}

/// The page script that gives a `<select>` its list, because this host cannot.
///
/// WebKit's `<select>` menu is a native popup, and there is no view for one to open into: the UI
/// is a web view rendered offscreen and composited into the game's own frame. A bare `<select>`
/// would therefore neither show its list nor be operable, which is a control the *previous* overlay
/// did serve — it was a real window with a real popup — so removing the window without replacing
/// this would have quietly broken every game that has a dropdown.
///
/// Injected at document start rather than left to each game, because it is plumbing every game
/// would otherwise repeat and none should write. It is also the only place that can see the
/// synthetic presses the host delivers: those are untrusted DOM events, and a browser never opens a
/// native popup for one.
///
/// It owns **no appearance**. The rows carry `data-tn-native-select-option` and the list carries
/// `data-tn-native-select`; colours, borders and type are the project's, exactly as `DebugOverlay`
/// leaves `[data-threenative-debug-overlay]` to the project. What is set here is geometry — where
/// the list sits, and that it scrolls — because an unpositioned list is not an unstyled control,
/// it is a broken one.
///
/// It reports whether the page holds the keyboard through the private `tnKeyFocus` channel, which
/// is what lets the host forward keys to a focused control, or to a menu that set `data-tn-keyboard`
/// on its root element, and leave every other key to the game.
pub(crate) const NATIVE_SELECT_SCRIPT: &str = r#"
(function () {
  var host = window.tnHost
    || (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tnHost);
  if (!host) return;                       // the web build keeps its own popup
  if (window.__tnNativeSelectInstalled) return;
  window.__tnNativeSelectInstalled = true;

  var list = null;
  var owner = null;
  var cursor = -1;

  function reportKeyFocus() {
    var active = document.activeElement;
    var holds = document.documentElement.hasAttribute('data-tn-keyboard')
      || !!active && (active.isContentEditable
      || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'
      || active.tagName === 'SELECT' || active.hasAttribute('data-tn-native-select'));
    var handlers = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.tnKeyFocus;
    if (handlers) handlers.postMessage(holds ? '1' : '0');
  }

  function close() {
    if (list && list.parentNode) list.parentNode.removeChild(list);
    list = null;
    owner = null;
    cursor = -1;
    reportKeyFocus();
  }

  function rows() {
    return list ? Array.prototype.slice.call(list.children) : [];
  }

  function highlight(next) {
    var all = rows();
    if (all.length === 0) return;
    cursor = Math.max(0, Math.min(all.length - 1, next));
    for (var i = 0; i < all.length; i++) {
      all[i].setAttribute('aria-selected', String(i === cursor));
    }
    all[cursor].scrollIntoView({ block: 'nearest' });
  }

  function pick(index) {
    var select = owner;
    var options = select ? Array.prototype.slice.call(select.options) : [];
    var option = options[index];
    close();
    if (!option || option.disabled) return;
    select.value = option.value;
    // `input` then `change`, bubbling: a listener written for the browser's own popup must run
    // unchanged, and the value has to be readable from `select.value` when it does.
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function open(select) {
    close();
    var options = Array.prototype.slice.call(select.options);
    if (options.length === 0) return;
    var rect = select.getBoundingClientRect();
    list = document.createElement('div');
    list.setAttribute('data-tn-native-select', '');
    list.setAttribute('role', 'listbox');
    list.style.position = 'fixed';
    list.style.left = rect.left + 'px';
    list.style.top = (rect.bottom + 2) + 'px';
    list.style.minWidth = rect.width + 'px';
    list.style.maxHeight = Math.max(80, Math.min(320, window.innerHeight - rect.bottom - 16)) + 'px';
    list.style.overflowY = 'auto';
    list.style.zIndex = '2147483000';
    options.forEach(function (option, index) {
      var row = document.createElement('div');
      row.setAttribute('role', 'option');
      row.setAttribute('data-tn-native-select-option', '');
      // The host only routes a press to the page inside a published rectangle, and the page
      // publishes the rectangles it can see. A row that did not mark itself here could never be
      // clicked at all — the press would fall through to the game behind the HUD.
      row.setAttribute('data-tn-interactive', '');
      row.textContent = option.textContent;
      if (option.disabled) row.setAttribute('aria-disabled', 'true');
      if (index === select.selectedIndex) row.setAttribute('aria-selected', 'true');
      row.addEventListener('click', function () {
        if (!option.disabled) pick(index);
      });
      list.appendChild(row);
    });
    document.body.appendChild(list);
    owner = select;
    cursor = select.selectedIndex;
    // Focus the control the list belongs to, not the list: the page's own key handlers already
    // ignore keys while a form control has focus, and that is the state this is in.
    if (select.focus) select.focus({ preventScroll: true });
    reportKeyFocus();
  }

  function selectFor(target) {
    if (!target || !target.closest) return null;
    var found = target.closest('select');
    return found && !found.disabled ? found : null;
  }

  document.addEventListener('pointerdown', function (event) {
    var target = event.target;
    if (list && target && target.closest && target.closest('[data-tn-native-select]')) return;
    var select = selectFor(target);
    if (select) {
      // Swallowed in the capture phase so the control's own default handling cannot race the list.
      event.preventDefault();
      event.stopPropagation();
      if (owner === select) close(); else open(select);
      return;
    }
    close();
  }, true);

  document.addEventListener('keydown', function (event) {
    if (!list) return;
    var handled = true;
    if (event.key === 'ArrowDown') highlight(cursor + 1);
    else if (event.key === 'ArrowUp') highlight(cursor - 1);
    else if (event.key === 'Home') highlight(0);
    else if (event.key === 'End') highlight(rows().length - 1);
    else if (event.key === 'Enter' || event.key === ' ') pick(cursor);
    else if (event.key === 'Escape' || event.key === 'Tab') close();
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  // A menu asks for every key with <html data-tn-keyboard>, focused control or not.
  new MutationObserver(reportKeyFocus).observe(document, { subtree: true, attributeFilter: ['data-tn-keyboard'] });
  document.addEventListener('DOMContentLoaded', reportKeyFocus);
  document.addEventListener('focusin', reportKeyFocus, true);
  document.addEventListener('focusout', reportKeyFocus, true);
})();
"#;

/// Enough of a MIME table for a built UI bundle. A wrong type here is a stylesheet the page
/// silently ignores, so the common ones are named rather than defaulted.
fn content_type(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("mp3") => "audio/mpeg",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("mp4" | "m4s") => "video/mp4",
        Some("webm") => "video/webm",
        _ => "application/octet-stream",
    }
}

/// When the next snapshot is due, and why — the cadence, kept pure so it can be a unit test.
///
/// The driver owns the view and the asynchronous callback; every decision about *when* to ask
/// again is made here. Three rules this type exists to state, all defects before they were tests:
///
/// - A capture is paced from a **deadline anchored at the request**, not from the previous answer.
///   Asking again a full `interval` after each completion made the real period the snapshot's round
///   trip *plus* the interval — about 30 ms for the measured 14 ms round trip against the page's own
///   16 ms frame, half the rate the page was painting. With the deadline anchored at the request, a
///   round trip shorter than a frame leaves the next ask already due.
/// - A **wake during an in-flight request is not lost.** A post, an input or a resize that arrives
///   before the answer used to have its urgent deadline overwritten by the completion's backoff, so
///   the change the game just made waited out the idle poll. `settled` honours the pending wake.
/// - The backoff is **how long the page has been quiet, not how many identical answers arrived.** A
///   page painting at its own frame rate against a 16 ms poll legitimately answers with the same
///   pixels whenever two asks land inside one of its frames, and counting that as idleness doubled
///   the wait to 32 ms immediately: a hole wider than the frame it was pacing, in a stream that had
///   nothing wrong with it. `IDLE_INTERVAL` is what the old chain of doublings summed to
///   (16+32+64+128 ms), so a page that has genuinely stopped is polled as slowly as it was before.
struct Cadence {
    /// When the next snapshot may be asked for.
    next_at: Instant,
    /// When the page last had something new to show: a change, or a post that is about to be one.
    changed_at: Instant,
    /// A wake arrived while a request was in flight, so the next one is urgent.
    wake_pending: bool,
}

impl Cadence {
    fn new(now: Instant) -> Self {
        Self {
            next_at: now,
            changed_at: now,
            wake_pending: false,
        }
    }

    /// A request arrived from the game: the page is about to change, so stop backing off.
    fn wake(&mut self, now: Instant) {
        self.changed_at = now;
        self.wake_pending = true;
        self.next_at = now;
    }

    /// A snapshot just went out: anchor the next deadline at the request, not at its answer.
    fn requested(&mut self, now: Instant) {
        self.wake_pending = false;
        self.next_at = now + BUSY_INTERVAL;
    }

    /// A snapshot came back. `changed` is false for a byte-identical frame or a failed read.
    fn settled(&mut self, now: Instant, changed: bool) {
        if changed {
            self.changed_at = now;
        }
        if self.wake_pending {
            // The page moved since this request went out; do not make the change wait out a backoff.
            self.wake_pending = false;
            self.next_at = now;
        } else if !changed {
            self.next_at = now + self.wait(now);
        }
        // A change leaves the deadline `requested` set: a round trip shorter than a frame leaves the
        // next ask already due, a longer one makes it due now. Either way no interval is added.
    }

    /// How long an unchanged page waits from this answer: one page frame while it is still moving,
    /// the idle poll once it has been quiet for that long.
    fn wait(&self, now: Instant) -> Duration {
        if self.quiet(now) >= IDLE_INTERVAL {
            IDLE_INTERVAL
        } else {
            BUSY_INTERVAL
        }
    }

    /// How long the page has shown nothing new.
    fn quiet(&self, now: Instant) -> Duration {
        now.duration_since(self.changed_at)
    }

    fn due(&self, now: Instant) -> bool {
        now >= self.next_at
    }
}

// Share libc's stdout FILE lock with the C++ diagnostics; Rust stdout has a separate lock.
fn write_snapshot_line(line: &str) -> std::io::Result<()> {
    unsafe extern "C" {
        static stdout: *mut std::ffi::c_void;
        fn puts(line: *const std::ffi::c_char) -> std::ffi::c_int;
        fn fflush(stream: *mut std::ffi::c_void) -> std::ffi::c_int;
    }
    let line = std::ffi::CString::new(line)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;
    // puts writes the entire string and its newline while holding the FILE lock.
    unsafe {
        if puts(line.as_ptr()) < 0 {
            return Err(std::io::Error::last_os_error());
        }
        if fflush(stdout) != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

pub fn emit_snapshot_line(line: &str) {
    if let Err(error) = write_snapshot_line(line) {
        use std::io::Write;
        let _ = writeln!(std::io::stderr().lock(), "UI snapshot diagnostic write failed: {error}");
    }
}

/// One line per snapshot asked for and answered, only when `TN_UI_SNAPSHOT_TRACE` is set.
///
/// `TN_UI_SNAPSHOT` aggregates a second, and a second cannot separate the two reasons a gap appears
/// in the composited frames: the cadence waiting between asks, or the page having nothing new to
/// hand back. Those have opposite fixes, and the aggregate logs the same line for both. The durations
/// here are what distinguishes them — but only durations, never an absolute time, because this runs
/// on the web thread and its clock shares no origin with the game thread's composite trace.
fn trace_snapshot(event: &str, request: u64, detail: &str) {
    static ENABLED: std::sync::LazyLock<bool> =
        std::sync::LazyLock::new(|| std::env::var_os("TN_UI_SNAPSHOT_TRACE").is_some());
    if !*ENABLED {
        return;
    }
    emit_snapshot_line(&format!("TN_UI_SNAPSHOT_TRACE:{{\"event\":\"{event}\",\"n\":{request}{detail}}}"));
}

/// The web thread's state machine: drain the game's requests, then take a snapshot if one is due.
struct Driver {
    shared: Arc<Shared>,
    view: WebView,
    window: gtk::OffscreenWindow,
    main_loop: Option<gtk::glib::MainLoop>,
    size: (u32, u32),
    loaded: bool,
    pointer_buttons: i32,
    in_flight: bool,
    /// When the outstanding request went out, so a request that never comes back is visible.
    in_flight_since: Instant,
    /// When the next capture is due, and the backoff/wake state behind it.
    cadence: Cadence,
    /// Snapshots asked for, and how long the last one took to come back.
    ///
    /// A snapshot is asked for once and answered once, and the loop waits for the answer before
    /// asking again — so an answer that never arrives stops the UI dead while everything else looks
    /// healthy. Reported once a second beside the cadence, because that failure has no other
    /// symptom a reader can act on.
    requests: u64,
    last_round_trip: Duration,
    /// Time the last completion spent copying and comparing, so the trace can separate WebKit's
    /// raster/IPC from this thread's own read of it.
    last_read: Duration,
    /// The parts of the last compositor read: WebKit drawing into the surface, then the copy out.
    last_draw: Duration,
    last_copy: Duration,
    last_report: Instant,
    /// The bytes published last, kept so an unchanged frame is not published at all.
    previous: Option<Arc<Vec<u8>>>,
    /// Buffers to write the next picture into. The game reads the one it took last until it takes
    /// another, so a few go round: a new one for each picture was 8 MB to fault in and to free.
    pool: BufferPool,
    /// Force one full invalidation before the next snapshot.
    ///
    /// Only the first request after create, and the first after a resize: at those points the page
    /// may have painted nothing at the current size, so WebKit has no invalidated region to
    /// snapshot and would hand back the previous (or blank) surface. Every later request relies on
    /// the page's own rAF, which invalidates exactly what changed; forcing a full redraw per poll
    /// makes WebKit re-raster the whole page on every ask, which is most of the measured round trip.
    force_draw: bool,
    /// Whether captures read the page's compositor frames rather than asking for a snapshot.
    /// Starts true unless `TN_UI_OVERLAY_CAPTURE=snapshot`, and goes false for good after
    /// `COMPOSITOR_MISS_LIMIT` requests in a row that never produced a complete frame.
    ///
    /// The page drives this one: each frame it commits is merged into `previous`, a page that does
    /// not change costs nothing, and only a driver without a `previous` asks for a whole frame.
    compositor: bool,
    /// Requests in a row that timed out, and partial frames dropped for want of a `previous`.
    misses: u32,
    partial_frames: u64,
    /// The last input or post the page has not answered with a frame yet.
    woken_at: Option<Instant>,
    /// The surface the view is drawn into, kept between frames and replaced when the size changes.
    surface: Option<gtk::cairo::ImageSurface>,
    /// Moving average of a capture's round trip, which the pacing aims by.
    capture_time: Duration,
    /// `TN_UI_OVERLAY_PACE=off` captures as often as the cadence allows, whatever the game does.
    paced: bool,
}

impl Driver {
    fn new(
        shared: Arc<Shared>,
        view: WebView,
        window: gtk::OffscreenWindow,
        width: u32,
        height: u32,
        compositor: bool,
    ) -> Self {
        Self {
            shared,
            view,
            window,
            main_loop: None,
            size: (width, height),
            loaded: false,
            pointer_buttons: 0,
            in_flight: false,
            in_flight_since: Instant::now(),
            cadence: Cadence::new(Instant::now()),
            requests: 0,
            last_round_trip: Duration::ZERO,
            last_read: Duration::ZERO,
            last_draw: Duration::ZERO,
            last_copy: Duration::ZERO,
            last_report: Instant::now(),
            previous: None,
            pool: BufferPool::default(),
            force_draw: true,
            compositor,
            misses: 0,
            partial_frames: 0,
            woken_at: None,
            surface: None,
            capture_time: Duration::ZERO,
            paced: std::env::var("TN_UI_OVERLAY_PACE").map_or(true, |value| value != "off"),
        }
    }

    /// One line a second naming what the snapshot loop is doing, or not doing.
    fn report(&mut self, in_flight_since: Option<Instant>) {
        if self.last_report.elapsed() < Duration::from_secs(1) {
            return;
        }
        self.last_report = Instant::now();
        let now = self.last_report;
        let waiting = in_flight_since.map(|at| at.elapsed().as_millis()).unwrap_or(0);
        emit_snapshot_line(&format!(
            "TN_UI_SNAPSHOT:{{\"requests\":{},\"inFlight\":{},\"waitingMs\":{},\"lastRoundTripMs\":{},\"intervalMs\":{},\"quietMs\":{},\"counter\":{},\"capture\":\"{}\",\"partialFrames\":{},\"gameFrameMs\":{},\"taken\":{},\"ageMs\":{:.1},\"drawMs\":{:.1},\"copyMs\":{:.1}}}",
            self.requests,
            in_flight_since.is_some(),
            waiting,
            self.last_round_trip.as_millis(),
            self.cadence.wait(now).as_millis(),
            self.cadence.quiet(now).as_millis(),
            self.shared.frames.published(),
            if self.compositor { "compositor" } else { "snapshot" },
            self.partial_frames,
            self.shared.frames.game_pacing().1.as_millis(),
            self.shared.frames.taken.load(Ordering::Relaxed),
            self.shared.frames.age_us.load(Ordering::Relaxed) as f64 / 1000.0,
            self.last_draw.as_secs_f64() * 1000.0,
            self.last_copy.as_secs_f64() * 1000.0
        ));
    }

    fn loaded(&mut self) {
        self.loaded = true;
        // The first paint is worth asking for immediately: this is the frame that carries the
        // loading screen, and the game is still compiling modules behind it. A frame of the document
        // before this one is nothing to keep pixels from.
        self.previous = None;
        self.cadence.wake(Instant::now());
    }

    /// Drain the game's requests, then take a snapshot if one is due.
    ///
    /// Free-standing rather than a method because the snapshot's completion callback needs the same
    /// `Rc` this borrows from, and a `&mut self` method cannot hand that out.
    fn service(driver: &Rc<RefCell<Driver>>) {
        let mut this = driver.borrow_mut();
        while let Some(command) = this.shared.take_command() {
            match command {
                Command::Stop => {
                    if let Some(main_loop) = this.main_loop.take() {
                        main_loop.quit();
                    }
                    return;
                }
                Command::Resize { width, height } => this.resize(width, height),
                Command::Post(frame) => {
                    let script = format!(
                        "window.__tnUiReceive && window.__tnUiReceive({})",
                        serde_frame(&frame)
                    );
                    this.evaluate(&script);
                    this.wake();
                }
                Command::Pointer {
                    kind,
                    nx,
                    ny,
                    buttons,
                    pointer_id,
                } => {
                    let _ = pointer_id;
                    this.pointer(&kind, nx, ny, buttons);
                    this.wake();
                }
                Command::Key { keycode, modifiers, group, time, down } => {
                    this.key(keycode, modifiers, group, time, down);
                    this.wake();
                }
            }
        }
        if this.compositor && this.in_flight && this.in_flight_since.elapsed() > COMPOSITOR_TIMEOUT {
            this.compositor_missed();
        }
        let waiting = this.in_flight.then_some(this.in_flight_since);
        this.report(waiting);
        // The page commits its own frames to `committed`: polling it would only repaint what it shows.
        let wanted = !this.compositor || this.previous.is_none();
        if this.loaded && wanted && !this.in_flight && this.cadence.due(Instant::now()) && this.pace_open() {
            this.request(driver);
        }
    }

    fn native_event(&self, kind: gtk::gdk::EventType, keyboard: bool) -> Option<gtk::gdk::Event> {
        use gtk::glib::translate::*;
        let window = self.view.window()?;
        let seat = self.view.display().default_seat()?;
        let mut event = gtk::gdk::Event::new(kind);
        // GDK owns the event and releases this reference with it.
        unsafe {
            let raw: *mut gtk::gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
            (*raw).any.window = window.into_glib_ptr();
            (*raw).any.send_event = 1;
        }
        let device = if keyboard { seat.keyboard() } else { seat.pointer() };
        event.set_device(device.as_ref());
        Some(event)
    }

    fn key(&self, keycode: u32, modifiers: u32, group: u32, time: u32, down: bool) {
        use gtk::glib::translate::*;
        let Some(keymap) = gtk::gdk::Keymap::for_display(&self.view.display()) else { return; };
        let state = gtk::gdk::ModifierType::from_bits_truncate(modifiers);
        let Some((keyval, _, _, _)) = keymap.translate_keyboard_state(keycode, state, group as i32) else { return; };
        let kind = if down { gtk::gdk::EventType::KeyPress } else { gtk::gdk::EventType::KeyRelease };
        let Some(mut event) = self.native_event(kind, true) else { return; };
        unsafe {
            let raw: *mut gtk::gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
            (*raw).key.time = time;
            (*raw).key.state = modifiers;
            (*raw).key.keyval = keyval;
            (*raw).key.hardware_keycode = keycode as u16;
            (*raw).key.group = group as u8;
        }
        gtk::main_do_event(&mut event);
    }

    fn pointer(&mut self, kind: &str, nx: f32, ny: f32, buttons: i32) {
        use gtk::glib::translate::*;
        use gtk::gdk::EventType;
        let cancelled = kind == "pointercancel";
        if cancelled {
            self.shared.set_keyboard_captured(false);
            self.evaluate("document.activeElement && document.activeElement.blur()");
        }
        let next = if cancelled { 0 } else { buttons };
        let event_kind = match kind {
            "pointerdown" => EventType::ButtonPress,
            "pointerup" | "pointercancel" => EventType::ButtonRelease,
            "pointermove" => EventType::MotionNotify,
            _ => return,
        };
        if kind == "pointerdown" {
            self.view.grab_focus();
            if let Some(mut focus) = self.native_event(EventType::FocusChange, true) {
                unsafe {
                    let raw: *mut gtk::gdk::ffi::GdkEvent = focus.to_glib_none_mut().0;
                    (*raw).focus_change.in_ = 1;
                }
                gtk::main_do_event(&mut focus);
            }
        }
        let x = if cancelled { -1.0 } else { nx as f64 * self.view.allocated_width() as f64 };
        let y = if cancelled { -1.0 } else { ny as f64 * self.view.allocated_height() as f64 };
        let changed = self.pointer_buttons ^ next;
        // DOM buttons are left/right/middle = 1/2/4; GDK's button numbers are 1/3/2.
        for (mask, button) in [(1, 1), (2, 3), (4, 2)] {
            if event_kind != EventType::MotionNotify && changed & mask == 0 { continue; }
            let Some(mut event) = self.native_event(event_kind, false) else { return; };
            let state = ((self.pointer_buttons & 1) << 8)
                | ((self.pointer_buttons & 4) << 7) | ((self.pointer_buttons & 2) << 9);
            unsafe {
                let raw: *mut gtk::gdk::ffi::GdkEvent = event.to_glib_none_mut().0;
                let time = (gtk::glib::monotonic_time() / 1000) as u32;
                if event_kind == EventType::MotionNotify {
                    (*raw).motion.x = x;
                    (*raw).motion.y = y;
                    (*raw).motion.state = state as u32;
                    (*raw).motion.time = time;
                } else {
                    (*raw).button.x = x;
                    (*raw).button.y = y;
                    (*raw).button.state = state as u32;
                    (*raw).button.time = time;
                    (*raw).button.button = button;
                }
            }
            gtk::main_do_event(&mut event);
            if event_kind == EventType::MotionNotify { break; }
            self.pointer_buttons ^= mask;
        }
        self.pointer_buttons = next;
    }

    /// A request arrived from the game: the page is about to change, so stop backing off.
    fn wake(&mut self) {
        let now = Instant::now();
        self.woken_at = Some(now);
        self.cadence.wake(now);
    }

    fn resize(&mut self, width: u32, height: u32) {
        if (width, height) == self.size || width == 0 || height == 0 {
            return;
        }
        self.size = (width, height);
        self.window.set_size_request(width as i32, height as i32);
        self.view.set_size_request(width as i32, height as i32);
        // The page has not painted at the new size, so the next snapshot needs one forced
        // invalidation or it reads the old-size backing store. A frame of the old size, or of a
        // turned one with as many bytes, is nothing to keep pixels from.
        self.force_draw = true;
        self.previous = None;
        self.wake();
    }

    fn evaluate(&self, script: &str) {
        // The completion is unused on purpose: whether an injection landed is the playtest
        // bridge's own business, and an error here means the page has not installed its handler
        // yet, which is a race rather than a fault.
        self.view.evaluate_javascript(
            script,
            None,
            None,
            gtk::gio::Cancellable::NONE,
            |_| {},
        );
    }

    /// Mark one capture as asked for.
    fn begin_request(&mut self) {
        self.in_flight = true;
        self.in_flight_since = Instant::now();
        self.cadence.requested(self.in_flight_since);
        self.requests += 1;
        trace_snapshot("request", self.requests, "");
    }

    /// Ask the page for a frame that covers the whole surface. `committed` takes it from there and
    /// `service` gives up on it after `COMPOSITOR_TIMEOUT`.
    fn request_compositor(&mut self) {
        self.begin_request();
        self.evaluate(COMPOSITOR_NUDGE);
    }

    fn request(&mut self, driver: &Rc<RefCell<Driver>>) {
        if self.compositor {
            return self.request_compositor();
        }
        self.begin_request();
        // See `force_draw`: only the first ask after create, and the first after a resize, need a
        // full invalidation. The page's own rAF invalidates every later change, and re-rasterizing
        // the whole page on every poll is the cost this avoids.
        if self.force_draw {
            self.view.queue_draw();
            self.force_draw = false;
        }
        let driver = Rc::clone(driver);
        self.view.snapshot(
            SnapshotRegion::Visible,
            SnapshotOptions::NONE,
            gtk::gio::Cancellable::NONE,
            move |result| driver.borrow_mut().complete(result),
        );
    }

    fn complete(&mut self, result: Result<gtk::cairo::Surface, gtk::glib::Error>) {
        self.in_flight = false;
        let now = Instant::now();
        // Request -> callback: WebKit's raster and snapshot IPC. The copy and compare that follow
        // are this thread's own work and are timed separately, so a run can say which dominates.
        self.last_round_trip = self.in_flight_since.elapsed();
        self.capture_time = (self.capture_time * 3 + self.last_round_trip) / 4;
        let read_started = Instant::now();
        let read = self.read(result);
        self.last_read = read_started.elapsed();
        self.settle(read, now);
    }

    /// The page committed a frame: merge what it repainted into the picture, and publish a change.
    fn committed(&mut self) {
        trace_snapshot("commit", self.requests, &format!(",\"waiting\":{}", self.in_flight));
        if !self.compositor {
            return;
        }
        let read_started = Instant::now();
        // Also before the page has loaded: WebKit sends no next frame until this one is drawn.
        let read = self.read_view();
        if !self.loaded {
            return;
        }
        let Some(read) = read else {
            // With a picture to keep from, only a read that failed gets here, and what that frame
            // repainted does not come again: `service` asks for a whole one.
            self.partial_frames += 1;
            self.previous = None;
            return;
        };
        let now = Instant::now();
        // From the request, or from the input or post that the page answers with this frame.
        let asked = self.in_flight.then_some(self.in_flight_since);
        if let Some(asked) = asked.or(self.woken_at) {
            self.last_round_trip = now.duration_since(asked);
        }
        self.woken_at = None;
        self.in_flight = false;
        self.misses = 0;
        self.last_read = read_started.elapsed();
        self.settle(Some(read), now);
    }

    /// No complete frame arrived in time. A page that cannot be read this way is read the old way.
    fn compositor_missed(&mut self) {
        self.in_flight = false;
        self.misses += 1;
        self.last_round_trip = self.in_flight_since.elapsed();
        self.cadence.settled(Instant::now(), false);
        if self.misses >= COMPOSITOR_MISS_LIMIT {
            emit_snapshot_line(&format!(
                "TN_UI_SNAPSHOT:{{\"fallback\":\"snapshot\",\"misses\":{}}}",
                self.misses
            ));
            self.compositor = false;
            self.force_draw = true;
            if let Some(window) = self.window.window() {
                window.thaw_updates();
            }
        }
    }

    /// Publish what a capture read, or back off when it read nothing usable.
    fn settle(&mut self, read: Option<Picture>, now: Instant) {
        let Some(Picture { width, height, stride, pixels, dirty }) = read else {
            // A snapshot that failed or came back in a shape we cannot upload: try again, but not
            // in a tight loop, so a permanently broken web view cannot spin a core.
            self.cadence.settled(now, false);
            self.trace_settled(now, false);
            return;
        };
        let changed = dirty.any();
        if changed {
            self.pool.changed(&dirty);
            if let Some(previous) = self.previous.replace(Arc::clone(&pixels)) {
                self.pool.keep(previous, dirty.clone());
            }
            self.shared.frames.publish(pixels, width, height, stride, dirty);
        } else {
            self.pool.keep(pixels, dirty);
        }
        self.cadence.settled(now, changed);
        self.trace_settled(now, changed);
    }

    /// The decision this completion bought, in the durations the composite trace can be read against.
    fn trace_settled(&self, now: Instant, changed: bool) {
        trace_snapshot(
            "settled",
            self.requests,
            &format!(
                ",\"changed\":{},\"snapshotMs\":{},\"readMs\":{},\"quietMs\":{},\"waitMs\":{}",
                changed,
                self.last_round_trip.as_millis(),
                self.last_read.as_millis(),
                self.cadence.quiet(now).as_millis(),
                self.cadence.wait(now).as_millis()
            ),
        );
    }

    /// Read a completed snapshot into a pooled buffer, or `None` if it is not something we can use.
    ///
    /// The returned flag is the "unchanged" the cadence backs off on, decided in the same pass that
    /// copies the pixels: the frame is compared against `previous` row by row as it is copied, so an
    /// idle HUD no longer pays a second full sweep of an 8.3 MB `memcmp` after the copy.
    fn read(
        &mut self,
        result: Result<gtk::cairo::Surface, gtk::glib::Error>,
    ) -> Option<Picture> {
        let surface = result.ok()?;
        surface.flush();
        let mut image = gtk::cairo::ImageSurface::try_from(surface).ok()?;
        let width = image.width();
        let height = image.height();
        let stride = image.stride();
        if width <= 0 || height <= 0 || stride <= 0 {
            return None;
        }
        let length = (stride as usize) * (height as usize);
        let data = image.data().ok()?;
        if data.len() < length {
            return None;
        }
        let previous = self.previous.clone();
        let (mut pixels, _) = self.pool.take(width as usize, height as usize, stride as usize);
        let unchanged = copy_and_compare(
            &data[..length],
            stride as usize,
            previous.as_deref().map(Vec::as_slice),
            Arc::get_mut(&mut pixels).expect("the pool hands out buffers nobody reads"),
        );
        let (width, height) = (width as u32, height as u32);
        let dirty = Tiles::new(width as usize, height as usize, !unchanged);
        Some(Picture { width, height, stride: stride as u32, pixels, dirty })
    }
}

impl Driver {
    /// Whether the game is about to want a frame, so a capture started now is not wasted.
    fn pace_open(&self) -> bool {
        if !self.paced {
            return true;
        }
        let (since_acquire, frame) = self.shared.frames.game_pacing();
        pace_open(since_acquire, self.in_flight_since.elapsed(), frame, self.capture_time)
    }

    /// Draw the view into the kept surface and copy it out, or `None` when the frame is partial.
    fn read_view(&mut self) -> Option<Picture> {
        use gtk::cairo::{Context, Format, ImageSurface, Operator};
        // A compositor commit can beat GTK's layout pass. Drawing the unallocated view
        // raises a GTK critical, even if it still reports the previous frame's dimensions.
        self.window.check_resize();
        let (width, height) = (self.view.allocated_width(), self.view.allocated_height());
        if width <= 0 || height <= 0 {
            return None;
        }
        if self.surface.as_ref().map(|s| (s.width(), s.height())) != Some((width, height)) {
            self.surface = Some(ImageSurface::create(Format::ARgb32, width, height).ok()?);
        }
        let surface = self.surface.as_mut()?;
        let drawing = Instant::now();
        {
            let context = Context::new(&*surface).ok()?;
            context.set_operator(Operator::Clear);
            context.paint().ok()?;
            context.set_operator(Operator::Over);
            self.view.draw(&context);
        }
        surface.flush();
        self.last_draw = drawing.elapsed();
        // A frame of the size before a resize completes nothing.
        if (width as u32, height as u32) != self.size {
            return None;
        }
        let copying = Instant::now();
        let stride = surface.stride();
        let length = stride as usize * height as usize;
        let data = surface.data().ok()?;
        let (width, height, stride) = (width as usize, height as usize, stride as usize);
        let previous = self.previous.clone().filter(|previous| previous.len() == length);
        let (mut pixels, stale) = self.pool.take(width, height, stride);
        let dirty = copy_composited(
            &data[..length],
            stride,
            width,
            previous.as_deref().map(Vec::as_slice),
            &stale,
            Arc::get_mut(&mut pixels).expect("the pool hands out buffers nobody reads"),
        );
        self.last_copy = copying.elapsed();
        match dirty {
            Some(dirty) => {
                Some(Picture { width: width as u32, height: height as u32, stride: stride as u32, pixels, dirty })
            }
            None => {
                self.pool.keep(pixels, Tiles::new(width, height, true));
                None
            }
        }
    }
}

/// What a capture read: the whole picture, and what of it differs from the one before.
struct Picture {
    width: u32,
    height: u32,
    stride: u32,
    pixels: Arc<Vec<u8>>,
    dirty: Tiles,
}

/// Picture buffers that go round, each with the part in which it is older than the newest picture.
#[derive(Default)]
struct BufferPool {
    idle: Vec<(Arc<Vec<u8>>, Tiles)>,
}

impl BufferPool {
    /// The page's newest, the one the game reads, the one in the mailbox, and one to write.
    const LIMIT: usize = 4;

    /// A buffer that nobody else reads, and where it is old: everywhere, for a new one.
    fn take(&mut self, width: usize, height: usize, stride: usize) -> (Arc<Vec<u8>>, Tiles) {
        let whole = Tiles::new(width, height, true);
        self.idle.retain(|(pixels, stale)| pixels.len() == stride * height && stale.columns == whole.columns);
        match self.idle.iter_mut().position(|(pixels, _)| Arc::get_mut(pixels).is_some()) {
            Some(free) => self.idle.swap_remove(free),
            None => (Arc::new(vec![0; stride * height]), whole),
        }
    }

    /// The newest picture moved on in `dirty`, and every buffer kept here did not.
    fn changed(&mut self, dirty: &Tiles) {
        self.idle.retain(|(_, stale)| (stale.columns, stale.rows) == (dirty.columns, dirty.rows));
        for (_, stale) in &mut self.idle {
            stale.add(dirty);
        }
    }

    /// Keep a buffer that is `stale` against the newest picture, also while the game still reads it.
    fn keep(&mut self, pixels: Arc<Vec<u8>>, stale: Tiles) {
        if self.idle.len() < Self::LIMIT {
            self.idle.push((pixels, stale));
        }
    }
}

/// Pictures that a page hands over whole, in memory.
/// ponytail: a change uploads the whole picture. Compare by tile as `copy_composited` does if such a system is common.
#[derive(Default)]
pub struct WholePictures {
    newest: Option<Arc<Vec<u8>>>,
    pool: BufferPool,
}

impl WholePictures {
    /// Publish `data`, `height` rows of BGRA, unless it is the picture before.
    pub fn publish(&mut self, frames: &Mailbox, data: &[u8], width: u32, height: u32) {
        if width == 0 || height == 0 || data.len() < width as usize * 4 * height as usize {
            return;
        }
        let stride = data.len() / height as usize;
        let data = &data[..stride * height as usize];
        let whole = Tiles::new(width as usize, height as usize, true);
        let (mut pixels, _) = self.pool.take(width as usize, height as usize, stride);
        let unchanged = copy_and_compare(
            data,
            stride,
            self.newest.as_deref().map(Vec::as_slice),
            Arc::get_mut(&mut pixels).expect("the pool hands out buffers nobody reads"),
        );
        if unchanged {
            return self.pool.keep(pixels, whole);
        }
        if let Some(older) = self.newest.replace(Arc::clone(&pixels)) {
            self.pool.keep(older, whole.clone());
        }
        frames.publish(pixels, width, height, stride as u32, whole);
    }
}

/// Copy `data` into `buffer` one row at a time, deciding equality against `previous` as it goes.
///
/// `row` is the stride in bytes. Returns true only when every copied byte matches a `previous` of
/// the same length — the exact "unchanged" the cadence used to derive from a second `memcmp`.
/// A `previous` of a different length (a resize) is never unchanged. The comparison short-circuits
/// the moment a row differs, but the copy never stops.
fn copy_and_compare(
    data: &[u8],
    row: usize,
    previous: Option<&[u8]>,
    buffer: &mut Vec<u8>,
) -> bool {
    buffer.clear();
    buffer.reserve(data.len());
    let previous = previous.filter(|previous| previous.len() == data.len());
    let mut unchanged = previous.is_some();
    match previous {
        Some(previous) => {
            let mut start = 0;
            while start < data.len() {
                let end = (start + row).min(data.len());
                let chunk = &data[start..end];
                if unchanged && chunk != &previous[start..end] {
                    unchanged = false;
                }
                buffer.extend_from_slice(chunk);
                start = end;
            }
        }
        None => buffer.extend_from_slice(data),
    }
    unchanged
}

/// Merge a compositor frame over `previous` into `buffer` and say where the picture changed, or `None`
/// when the frame is partial and there is no `previous` to complete it.
///
/// `width` is in pixels and `row` is the stride in bytes. A zero pixel was not repainted, because the
/// coverage plate (`COMPOSITOR_STYLE`) leaves a non-zero word on every pixel that was: it keeps the
/// pixel of `previous`. The coverage word itself is written back as transparent, so what the game
/// blends is the page. `buffer` is an older picture that differs from `previous` only in the `stale`
/// tiles: a page that repaints one marker costs a scan for it and a copy of it, not a full picture.
fn copy_composited(
    data: &[u8],
    row: usize,
    width: usize,
    previous: Option<&[u8]>,
    stale: &Tiles,
    buffer: &mut [u8],
) -> Option<Tiles> {
    let height = data.len() / row;
    let Some(previous) = previous else {
        for (source, out) in data.chunks_exact(row).zip(buffer.chunks_exact_mut(row)) {
            for (source, out) in source[..width * 4].chunks_exact(4).zip(out.chunks_exact_mut(4)) {
                match word(source) {
                    0 => return None,
                    COVERAGE_PIXEL => out.fill(0),
                    _ => out.copy_from_slice(source),
                }
            }
        }
        return Some(Tiles::new(width, height, true));
    };
    for rect in stale.rects(width, height) {
        for y in rect.y as usize..(rect.y + rect.height) as usize {
            let from = y * row + rect.x as usize * 4;
            let to = from + rect.width as usize * 4;
            buffer[from..to].copy_from_slice(&previous[from..to]);
        }
    }
    let mut changed = Tiles::new(width, height, false);
    for y in 0..height {
        let line = y * row..y * row + width * 4;
        let tiles = &mut changed.set[y / Tiles::SIDE * changed.columns..];
        let parts = data[line.clone()].chunks(Tiles::SIDE * 4)
            .zip(previous[line.clone()].chunks(Tiles::SIDE * 4))
            .zip(buffer[line].chunks_mut(Tiles::SIDE * 4));
        for (((source, kept), out), tile) in parts.zip(tiles) {
            // Nothing repainted here, which is most of a HUD's frame.
            if source.iter().fold(0, |sum, byte| sum | byte) == 0 {
                continue;
            }
            // Without a branch for each pixel, so the compiler does several at once.
            let mut differs = 0;
            for ((source, kept), out) in source.chunks_exact(4).zip(kept.chunks_exact(4)).zip(out.chunks_exact_mut(4)) {
                let (painted, old) = (word(source), word(kept));
                let shown = if painted == COVERAGE_PIXEL { 0 } else { painted };
                let new = if painted == 0 { old } else { shown };
                differs |= new ^ old;
                out.copy_from_slice(&new.to_ne_bytes());
            }
            *tile |= differs != 0;
        }
    }
    Some(changed)
}

fn word(pixel: &[u8]) -> u32 {
    u32::from_ne_bytes([pixel[0], pixel[1], pixel[2], pixel[3]])
}

/// Whether a capture started now lands just before the game takes its next frame.
///
/// `since_acquire` is the time since the game last took a frame, `since_capture` the time since the
/// last capture started, `frame` how long the game's frames take and `capture` how long a capture
/// takes. One capture per game frame is enough, because the game sees only the newest. A game that
/// outruns the capture, one that has not taken two frames yet and one too slow to aim at are not
/// paced, and neither is one that has stopped taking frames: the capture runs back to back.
fn pace_open(
    since_acquire: Duration,
    since_capture: Duration,
    frame: Duration,
    capture: Duration,
) -> bool {
    if frame.is_zero() || frame > PACE_CEILING || frame < capture * 2 || since_acquire > frame * 2 {
        return true;
    }
    if since_capture < since_acquire {
        return false;
    }
    since_acquire + capture + PACE_MARGIN >= frame
}

/// A JSON string literal holding `frame`, so a quote or a newline in the payload cannot end it.
pub(crate) fn serde_frame(frame: &str) -> String {
    let mut out = String::with_capacity(frame.len() + 2);
    out.push('"');
    for character in frame.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn snapshot_writer_rejects_embedded_nul() {
        let error = super::write_snapshot_line("TN_UI_SNAPSHOT:before\0after").unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
    }

    #[test]
    fn snapshot_writer_waits_for_the_c_stdout_lock() {
        unsafe extern "C" {
            static stdout: *mut std::ffi::c_void;
            fn flockfile(stream: *mut std::ffi::c_void);
            fn funlockfile(stream: *mut std::ffi::c_void);
        }
        struct TraceEnv(Option<std::ffi::OsString>);
        impl Drop for TraceEnv {
            fn drop(&mut self) {
                match &self.0 {
                    Some(value) => std::env::set_var("TN_UI_SNAPSHOT_TRACE", value),
                    None => std::env::remove_var("TN_UI_SNAPSHOT_TRACE"),
                }
            }
        }
        struct StdoutLock;
        impl Drop for StdoutLock {
            fn drop(&mut self) {
                unsafe { funlockfile(stdout) };
            }
        }
        let _trace_env = TraceEnv(std::env::var_os("TN_UI_SNAPSHOT_TRACE"));
        std::env::set_var("TN_UI_SNAPSHOT_TRACE", "1");
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        unsafe { flockfile(stdout) };
        let stdout_lock = StdoutLock;
        let writer = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            super::trace_snapshot("stdio-lock-test", 0, "");
            done_tx.send(()).unwrap();
        });
        started_rx.recv().unwrap();
        let while_locked = done_rx.recv_timeout(std::time::Duration::from_millis(100));
        drop(stdout_lock);
        writer.join().unwrap();
        assert!(matches!(while_locked, Err(std::sync::mpsc::RecvTimeoutError::Timeout)),
            "the actual snapshot writer bypassed the C stdout FILE lock");
        done_rx.recv_timeout(std::time::Duration::from_secs(1)).unwrap();
    }

    #[test]
    #[ignore = "requires an X11 display with WebKitGTK; run through test:ui-native"]
    fn ordinary_controls_use_native_focus_and_editing() {
        use super::{spawn, Command, Shared};
        use std::time::{Duration, Instant};
        fn wait(shared: &Shared, expected: &str) {
            let deadline = Instant::now() + Duration::from_secs(5);
            let mut observed = Vec::new();
            while Instant::now() < deadline {
                if let Some(frame) = shared.take_inbound() {
                    if frame == expected { return; }
                    observed.push(frame);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("expected {expected:?}; observed {observed:?}");
        }
        let directory = std::env::temp_dir().join(format!("tn-ui-input-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html>
<input style="position:absolute;left:0;top:0;width:200px;height:50px" id="field">
<button style="position:absolute;left:220px;top:0;height:50px" id="button">Done</button>
<script>
const send = text => window.webkit.messageHandlers.tnHost.postMessage(text);
field.addEventListener('focus', () => send('focused'));
field.addEventListener('blur', () => send('blurred'));
field.addEventListener('input', () => send('value=' + field.value));
field.addEventListener('keydown', event => {
  if (event.key === 'x') { event.preventDefault(); send('cancelled'); }
});
button.addEventListener('click', () => send('done=' + field.value));
send('loaded');
</script>"#).unwrap();
        // A Gdk critical on startup fails the packaged starter even if its first frame renders.
        let previous = glib::log_set_fatal_mask(Some("Gdk"), glib::LogLevels::LEVEL_CRITICAL);
        let started = spawn(directory.clone(), 640, 360);
        glib::log_set_fatal_mask(Some("Gdk"), previous);
        let mut overlay = started.expect("WebKit must start");
        wait(&overlay.shared, "loaded");
        for (kind, buttons) in [("pointerdown", 1), ("pointerup", 0)] {
            overlay.shared.send(Command::Pointer {
                kind: kind.into(), nx: 0.1, ny: 0.08, buttons, pointer_id: 1,
            });
        }
        wait(&overlay.shared, "focused");
        let key = |keycode, modifiers, group| {
            for down in [true, false] {
                overlay.shared.send(Command::Key {
                    keycode, modifiers, group, time: 0, down,
                });
            }
        };
        key(38, 1, 0); // Shift+A, X11 keycode (not SDL's USB usage).
        wait(&overlay.shared, "value=A");
        key(11, 0, 1); // French layout's é, preserving the original XKB group.
        wait(&overlay.shared, "value=Aé");
        key(22, 0, 1);
        wait(&overlay.shared, "value=A");
        key(56, 0, 0);
        key(56, 0, 0);
        wait(&overlay.shared, "value=Abb");
        key(22, 0, 0); // Backspace.
        wait(&overlay.shared, "value=Ab");
        key(113, 0, 0); // Left.
        key(119, 0, 0); // Delete.
        wait(&overlay.shared, "value=A");
        key(53, 0, 0); // Cancelled X.
        wait(&overlay.shared, "cancelled");
        for (kind, buttons) in [("pointerdown", 1), ("pointerup", 0)] {
            overlay.shared.send(Command::Pointer {
                kind: kind.into(), nx: 0.4, ny: 0.08, buttons, pointer_id: 1,
            });
        }
        wait(&overlay.shared, "done=A");
        assert!(!overlay.shared.keyboard_captured());
        for (kind, buttons) in [("pointerdown", 1), ("pointerup", 0)] {
            overlay.shared.send(Command::Pointer {
                kind: kind.into(), nx: 0.1, ny: 0.08, buttons, pointer_id: 1,
            });
        }
        wait(&overlay.shared, "focused");
        overlay.shared.send(Command::Pointer {
            kind: "pointercancel".into(), nx: 0.8, ny: 0.8, buttons: 0, pointer_id: 1,
        });
        wait(&overlay.shared, "blurred");
        assert!(!overlay.shared.keyboard_captured());
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// WebKit deadlocks when its thread exits while the page's messages arrive: the game never quit.
    #[test]
    #[ignore = "requires an X11 display with WebKitGTK; run through test:ui-native"]
    fn a_page_that_keeps_talking_does_not_hold_the_exit() {
        use std::time::{Duration, Instant};
        std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
        let directory = std::env::temp_dir().join(format!("tn-ui-exit-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html>
<div id="box" style="position:fixed;left:0;top:0;width:64px;height:64px"></div>
<script>
let frame = 0;
const talk = () => window.webkit.messageHandlers.tnHost.postMessage('talk');
const next = () => {
  box.style.background = `rgb(${frame++ % 250},0,0)`;
  talk();
  requestAnimationFrame(next);
};
requestAnimationFrame(next);
setInterval(talk, 0);
</script>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 160, 90).expect("WebKit must start");
        let start = Instant::now();
        while overlay.shared.take_inbound().is_none() {
            assert!(start.elapsed() < Duration::from_secs(10), "the page must talk");
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(300));
        let (done, exited) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            overlay.detach();
            let _ = done.send(());
        });
        exited.recv_timeout(Duration::from_secs(5)).expect("the web thread must exit");
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// A picture that the graphics card cannot share was refused, and WebKit does not get a refused buffer back: it
    /// made a new one for each picture, until the card was full. Such a picture goes through memory now.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn a_page_whose_pictures_cannot_be_shared_is_shown_and_does_not_grow() {
        use std::time::{Duration, Instant};
        std::env::set_var("TN_UI_WPE", "1");
        std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        let files = || {
            let mut open = 0;
            for process in std::fs::read_dir("/proc").unwrap().flatten() {
                let path = process.path();
                if std::fs::read_to_string(path.join("comm")).is_ok_and(|name| name.starts_with("WPEWebProcess")) {
                    open = open.max(std::fs::read_dir(path.join("fd")).map_or(0, |files| files.count()));
                }
            }
            open
        };
        let directory = std::env::temp_dir().join(format!("tn-ui-memory-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html>
<div id="box" style="position:fixed;left:0;top:0;width:64px;height:64px"></div>
<script>
let frame = 0;
const next = () => {
  box.style.background = `rgb(${100 + frame++ % 100},20,40)`;
  requestAnimationFrame(next);
};
requestAnimationFrame(next);
</script>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 640, 360).expect("WPE WebKit must start");
        let start = Instant::now();
        let mut wait_for = |count: u64| {
            while overlay.shared.frames.published() < count {
                assert!(start.elapsed() < Duration::from_secs(15), "picture {count} must come");
                overlay.shared.frames.acquire();
                std::thread::sleep(Duration::from_millis(2));
            }
        };
        wait_for(30);
        let before = files();
        assert!(before > 0, "the page's process must be found");
        wait_for(210);
        let after = files();
        assert!(after < before + 20, "the page's process went from {before} to {after} open files");
        let view = overlay.shared.frames.acquire().unwrap();
        // SAFETY: the held frame lives until the next acquire, and it is BGRA.
        let pixel = unsafe { std::slice::from_raw_parts(view.pixels.add(32 * view.stride as usize + 32 * 4), 4) };
        assert!((pixel[0], pixel[1], pixel[3]) == (40, 20, 255) && pixel[2] >= 100, "the box is {pixel:?}");
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// Nothing paced a CSS animation in WPE: it drew three times the pictures the game could show.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn a_css_animation_draws_no_more_than_the_page_clock() {
        a_moving_page_draws_once_a_refresh("");
    }

    /// The read of a committed picture came before GTK gave the view its new size, and GTK logged a critical fault.
    /// A playtest counts that as an error of the game.
    #[test]
    #[ignore = "requires an X11 display with WebKitGTK; run through test:ui-native"]
    fn a_page_is_drawn_only_after_gtk_gave_it_its_size() {
        use std::sync::atomic::{AtomicU32, Ordering};
        use std::time::Duration;
        static FAULTS: AtomicU32 = AtomicU32::new(0);
        std::env::set_var("TN_UI_WPE", "0");
        gtk::glib::log_set_default_handler(|domain, level, message| {
            eprintln!("{} {level:?}: {message}", domain.unwrap_or(""));
            if level == gtk::glib::LogLevel::Critical {
                FAULTS.fetch_add(1, Ordering::Relaxed);
            }
        });
        let directory = std::env::temp_dir().join(format!("tn-ui-size-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html>
<style>@keyframes go { to { transform: translateX(200px) } }</style>
<div style="width:64px;height:64px;background:red;animation:go 1s linear infinite alternate"></div>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 320, 180).expect("the page must start");
        std::thread::sleep(Duration::from_secs(2));
        for round in 1..=60 {
            overlay.shared.send(Command::Resize { width: 320 + round % 2 * 64, height: 180 + round % 3 * 20 });
            std::thread::sleep(Duration::from_millis(u64::from(30 + round % 17)));
        }
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
        assert_eq!(FAULTS.load(Ordering::Relaxed), 0, "GTK logged critical faults");
    }

    /// The page's script and the animation each drew a picture, 85 to 108 a second, and a slow graphics card lost a
    /// fifth of the game's frames.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn a_css_animation_and_a_moving_hud_share_one_picture() {
        a_moving_page_draws_once_a_refresh(
            r#"<div id="marker" style="width:32px;height:32px;position:fixed;background:#2a2"></div>
<script>let frame = 0; const next = () => { marker.style.left = `${frame++ % 100}px`; requestAnimationFrame(next); }; next();</script>"#,
        );
    }

    fn a_moving_page_draws_once_a_refresh(more: &str) {
        use std::time::Duration;
        std::env::set_var("TN_UI_WPE", "1");
        std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        let directory = std::env::temp_dir().join(format!("tn-ui-pace-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let page = r#"<!doctype html>
<style>@keyframes go { to { transform: translateX(200px) } }</style>
<div style="width:64px;height:64px;background:red;animation:go 1s linear infinite alternate"></div>"#;
        std::fs::write(directory.join("index.html"), format!("{page}{more}")).unwrap();
        let mut overlay = super::spawn(directory.clone(), 320, 180).expect("WPE WebKit must start");
        std::thread::sleep(Duration::from_secs(2));
        let before = overlay.shared.frames.published();
        std::thread::sleep(Duration::from_secs(3));
        let drawn = overlay.shared.frames.published() - before;
        assert!((120..=210).contains(&drawn), "{drawn} pictures in 3 s, not 180");
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// The page drew on a 16 ms timer of its own, so a state of the game waited for it, and on 0 to 16 ms more. The
    /// marker keeps the page drawing, as a HUD in a fight does.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn a_state_of_the_game_is_in_the_pages_next_picture_at_once() {
        use std::time::{Duration, Instant};
        std::env::set_var("TN_UI_WPE", "1");
        std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        let directory = std::env::temp_dir().join(format!("tn-ui-state-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html><style>div { position: fixed; width: 32px; height: 32px }</style>
<div id="state" style="left:0;top:0;background:#000"></div><div id="marker" style="top:64px;background:#a22"></div>
<script>
let frame = 0;
window.__tnUiReceive = (on) => { if (on === "still") frame = -1e9; else state.style.background = on === "on" ? "white" : "black"; };
const next = () => { if (frame >= 0) { marker.style.left = `${frame++ % 100}px`; requestAnimationFrame(next); } };
requestAnimationFrame(next);
window.webkit.messageHandlers.tnHost.postMessage("ready");
</script>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 160, 120).expect("WPE WebKit must start");
        let start = Instant::now();
        while overlay.shared.take_inbound().is_none() {
            assert!(start.elapsed() < Duration::from_secs(15), "the page must talk");
            std::thread::sleep(Duration::from_millis(5));
        }
        overlay.shared.send(Command::Post("off".to_string())); // nothing waits before the first state
        std::thread::sleep(Duration::from_millis(500));
        let mut waits: Vec<_> = (0..40u64).map(|round| {
            // Every phase of a 16 ms clock.
            std::thread::sleep(Duration::from_millis(100 + round * 7 % 16));
            let on = round % 2 == 0;
            let posted = Instant::now();
            overlay.shared.send(Command::Post(if on { "on" } else { "off" }.to_string()));
            assert!(!crate::wpe::state_drawn(), "state {round} is not on the page yet");
            loop {
                if let Some(view) = overlay.shared.frames.acquire() {
                    // SAFETY: the held frame lives until the next acquire, and it is BGRA.
                    let green = unsafe { *view.pixels.add(16 * view.stride as usize + 16 * 4 + 1) };
                    if (green > 128) == on {
                        // The present behind this state stops its wait.
                        while !crate::wpe::state_drawn() {
                            assert!(posted.elapsed() < Duration::from_secs(5), "state {round} must count as drawn");
                            std::thread::sleep(Duration::from_micros(200));
                        }
                        break posted.elapsed();
                    }
                }
                assert!(posted.elapsed() < Duration::from_secs(5), "state {round} must be drawn");
                std::thread::sleep(Duration::from_micros(200));
            }
        }).collect();
        waits.sort();
        println!("a state is in the picture after {:?}, the slowest of 40 {:?}", waits[20], waits[39]);
        assert!(waits[20] < Duration::from_millis(8), "{waits:?}");
        // A hidden HUD gets states and draws nothing. After a few of them no present waits for it.
        let post = |state: &str| {
            overlay.shared.send(Command::Post(state.to_string()));
            let drawn = crate::wpe::state_drawn();
            std::thread::sleep(Duration::from_millis(100));
            drawn
        };
        post("still");
        assert!((0..6).map(|_| post("off")).last().unwrap(), "a page that draws nothing holds no present");
        // It draws again, and the present waits for it again.
        post("on");
        assert!(!post("off"), "a page that draws is waited for");
        // SAFETY: the function reads no pointer.
        unsafe { crate::wpe::terminated(std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) };
        assert!(crate::wpe::state_drawn(), "a page that died holds no present");
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// WebKit ends the whole process when its sandbox does not start, so such a system keeps the WebKitGTK page.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn a_system_without_the_sandbox_keeps_the_webkitgtk_page() {
        use std::time::{Duration, Instant};
        if std::env::var_os("TN_TEST_NO_SANDBOX").is_none() {
            // The same system, but its bwrap is an empty file.
            let output = std::process::Command::new("/usr/bin/bwrap")
                .args(["--dev-bind", "/", "/", "--ro-bind", "/dev/null", "/usr/bin/bwrap", "--die-with-parent", "--"])
                .arg(std::env::current_exe().unwrap())
                .args(["--ignored", "--nocapture", "a_system_without_the_sandbox_keeps_the_webkitgtk_page"])
                .env("TN_TEST_NO_SANDBOX", "1")
                .env("TN_UI_WPE", "1")
                .env("LIBGL_ALWAYS_SOFTWARE", "1")
                .output()
                .unwrap();
            let log = String::from_utf8_lossy(&output.stderr);
            assert!(output.status.success(), "{}: {log}", output.status);
            assert!(log.contains("TN_UI_WPE_REFUSED: WebKit's sandbox"), "{log}");
            return;
        }
        let directory = std::env::temp_dir().join(format!("tn-ui-sandbox-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(
            directory.join("index.html"),
            "<!doctype html><script>setTimeout(() => window.webkit.messageHandlers.tnHost.postMessage('here'), 300)</script>",
        )
        .unwrap();
        let mut overlay = super::spawn(directory.clone(), 640, 360).expect("the page must start");
        let start = Instant::now();
        while overlay.shared.take_inbound().is_none() {
            assert!(start.elapsed() < Duration::from_secs(10), "the page must answer");
            std::thread::sleep(Duration::from_millis(5));
        }
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// WPE has its own font and hinting, so small text was narrower than in the WebKitGTK page.
    #[test]
    #[ignore = "requires an X11 display with WPE WebKit 2.54; run through test:ui-native"]
    fn text_is_as_wide_in_both_pages() {
        use std::time::{Duration, Instant};
        if std::env::var_os("TN_TEST_WIDTHS").is_none() {
            // One process for each page: the two WebKits have the same type names.
            let widths = |wpe: &str| {
                let output = std::process::Command::new(std::env::current_exe().unwrap())
                    .args(["--ignored", "--nocapture", "text_is_as_wide_in_both_pages"])
                    .env("TN_TEST_WIDTHS", "1")
                    .env("TN_UI_WPE", wpe)
                    .output()
                    .unwrap();
                let text = String::from_utf8_lossy(&output.stdout).into_owned();
                text.lines().find_map(|line| line.split_once("WIDTHS ").map(|(_, widths)| widths.to_string())).expect("widths")
            };
            assert_eq!(widths("1"), widths("0"));
            return;
        }
        std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        let directory = std::env::temp_dir().join(format!("tn-ui-widths-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("index.html"), r#"<!doctype html><body><script>
const width = (font) => {
  const text = document.createElement("span");
  text.style.cssText = `position:absolute;white-space:nowrap;font:${font}`;
  text.textContent = "Soldat Helmut Kieserling 2 grenades";
  document.body.append(text);
  return text.getBoundingClientRect().width;
};
setTimeout(() => window.webkit.messageHandlers.tnHost.postMessage(
  "WIDTHS " + ["11px system-ui", "13px system-ui", "700 18px monospace"].map(width).join(" ")), 300);
</script>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 640, 360).expect("the page must start");
        let start = Instant::now();
        let widths = loop {
            if let Some(widths) = overlay.shared.take_inbound() {
                break widths;
            }
            assert!(start.elapsed() < Duration::from_secs(10), "the page must answer");
            std::thread::sleep(Duration::from_millis(5));
        };
        println!("{widths}");
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
    }

    /// GDK's own 60 Hz clock stood between the page's frame and its read: 33 ms at the median, now 3.
    #[test]
    #[ignore = "requires an X11 display with WebKitGTK; run through test:ui-native"]
    fn a_page_frame_is_read_as_soon_as_webkit_commits_it() {
        use std::time::{Duration, Instant};
        std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
        let directory = std::env::temp_dir().join(format!("tn-ui-commit-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        // Each frame says its number, and shows it as a shade of red.
        std::fs::write(directory.join("index.html"), r#"<!doctype html>
<div id="box" style="position:fixed;left:0;top:0;width:64px;height:64px"></div>
<script>
let frame = 0;
const next = () => {
  frame = (frame + 1) % 30;
  box.style.background = `rgb(${8 + frame * 8},0,0)`;
  window.webkit.messageHandlers.tnHost.postMessage(String(frame));
  requestAnimationFrame(next);
};
requestAnimationFrame(next);
</script>"#).unwrap();
        let mut overlay = super::spawn(directory.clone(), 160, 90).expect("WebKit must start");
        let (mut said, mut waits, mut counter) = ([None; 30], Vec::new(), 0);
        let start = Instant::now();
        while waits.len() < 300 && start.elapsed() < Duration::from_secs(20) {
            while let Some(message) = overlay.shared.take_inbound() {
                if let Ok(frame) = message.parse::<usize>() {
                    said[frame] = Some(Instant::now());
                }
            }
            if let Some(view) = overlay.shared.frames.acquire().filter(|view| view.counter != counter) {
                counter = view.counter;
                // SAFETY: the held frame lives until the next acquire, and it is BGRA.
                let red = unsafe { *view.pixels.add(32 * view.stride as usize + 32 * 4 + 2) } as usize;
                if let Some(at) = said.get_mut((red.max(8) - 8 + 4) / 8).and_then(Option::take) {
                    waits.push(at.elapsed());
                }
            }
            std::thread::sleep(Duration::from_micros(500));
        }
        // GDK paints nothing now, and a new size still reaches the page and comes back.
        overlay.shared.send(super::Command::Resize { width: 320, height: 180 });
        let resized = Instant::now();
        while overlay.shared.frames.acquire().map(|view| (view.width, view.height)) != Some((320, 180)) {
            assert!(resized.elapsed() < Duration::from_secs(5), "no picture of the new size");
            std::thread::sleep(Duration::from_millis(5));
        }
        overlay.detach();
        std::fs::remove_dir_all(directory).unwrap();
        assert!(waits.len() >= 300, "the page showed {} frames in 20 s", waits.len());
        waits.sort();
        let median = waits[waits.len() / 2];
        println!("a frame of the page is read {median:?} after its script, p95 {:?}", waits[waits.len() * 95 / 100]);
        assert!(median < Duration::from_millis(12), "a frame of the page waited {median:?}");
    }
    use super::*;

    fn words(values: &[u32]) -> Vec<u8> {
        values.iter().flat_map(|word| word.to_ne_bytes()).collect()
    }

    /// Merge into a new buffer: what is shown, and whether anything changed.
    fn merge(data: &[u8], row: usize, width: usize, previous: Option<&[u8]>) -> Option<(Vec<u8>, bool)> {
        let mut buffer = vec![0; data.len()];
        let whole = Tiles::new(width, data.len() / row, true);
        copy_composited(data, row, width, previous, &whole, &mut buffer).map(|dirty| (buffer, dirty.any()))
    }

    #[test]
    fn a_complete_compositor_frame_loses_the_coverage_pixel_and_keeps_the_page() {
        let page = 0x80_40_20_10u32;
        let data = words(&[COVERAGE_PIXEL, page, COVERAGE_PIXEL, 0xff_00_00_00]);
        assert_eq!(merge(&data, 8, 2, None), Some((words(&[0, page, 0, 0xff_00_00_00]), true)));
    }

    #[test]
    fn a_partial_compositor_frame_keeps_what_it_did_not_repaint() {
        let (old, new) = (0x80_40_20_10u32, 0xff_01_02_03u32);
        // Repainted: pixel 1 has a new color, pixel 2 is now clear. Pixels 0 and 3 were not touched.
        let data = words(&[0, new, COVERAGE_PIXEL, 0]);
        let previous = words(&[old; 4]);
        assert_eq!(merge(&data, 8, 2, None), None, "nothing to keep from");
        assert_eq!(merge(&data, 8, 2, Some(&previous)), Some((words(&[old, new, 0, old]), true)));
        assert_eq!(merge(&words(&[0; 4]), 8, 2, Some(&previous)), Some((previous.clone(), false)));
    }

    #[test]
    fn a_compositor_frame_is_unchanged_only_against_the_same_page() {
        let data = words(&[COVERAGE_PIXEL, 0x80_40_20_10]);
        let (published, _) = merge(&data, 8, 2, None).unwrap();
        assert!(!merge(&data, 8, 2, Some(&published)).unwrap().1);
        assert!(merge(&words(&[COVERAGE_PIXEL, 0x80_40_20_11]), 8, 2, Some(&published)).unwrap().1);
    }

    #[test]
    fn padding_after_the_last_pixel_of_a_row_is_not_a_hole() {
        // Two pixels of 4 bytes in a 12-byte stride: the last word is padding and may be zero.
        let data = words(&[COVERAGE_PIXEL, 0x80_40_20_10, 0, COVERAGE_PIXEL, 0xff_00_00_00, 0]);
        let (shown, changed) = merge(&data, 12, 2, None).unwrap();
        assert!(changed);
        assert_eq!(&shown[..8], &words(&[0, 0x80_40_20_10])[..]);
    }

    /// A 200 x 130 page, 4 x 3 tiles, on which only the pixels at `at` are painted.
    fn painted(at: &[(usize, usize, u32)]) -> Vec<u8> {
        let mut page = vec![0; 200 * 130 * 4];
        for (x, y, color) in at {
            page[(y * 200 + x) * 4..][..4].copy_from_slice(&color.to_ne_bytes());
        }
        page
    }

    #[test]
    fn two_far_parts_of_a_hud_are_two_small_rectangles() {
        let old = vec![0; 200 * 130 * 4];
        let mut buffer = old.clone();
        let nothing = Tiles::new(200, 130, false);
        // Two neighbors in the first row of tiles, and the last pixel, whose tile the picture cuts off.
        let data = painted(&[(63, 0, 7), (64, 63, 7), (199, 129, 7), (10, 100, COVERAGE_PIXEL)]);
        let dirty = copy_composited(&data, 800, 200, Some(&old), &nothing, &mut buffer).unwrap();
        assert_eq!(
            dirty.rects(200, 130),
            [Rect { x: 0, y: 0, width: 128, height: 64 }, Rect { x: 192, y: 128, width: 8, height: 2 }],
            "a repaint that shows the same pixel is no change"
        );
        assert_eq!(buffer, painted(&[(63, 0, 7), (64, 63, 7), (199, 129, 7)]));
    }

    /// The driver's own round: each picture is written into a buffer that is some pictures old, while the
    /// game holds one and the mailbox another. Every one must be whole, and no buffer is made after the first few.
    #[test]
    fn recycled_buffers_catch_up_with_the_pictures_they_missed() {
        let (mut pool, mailbox) = (BufferPool::default(), Mailbox::default());
        let (mut truth, mut shown) = (vec![0; 200 * 130 * 4], vec![0; 200 * 130 * 4]);
        let mut previous = Arc::new(truth.clone());
        let (mut buffers, mut version) = (std::collections::HashSet::new(), 0);
        for step in 0..60usize {
            let (x, y) = (step * 37 % 200, step * 53 % 130);
            let data = painted(&[(x, y, step as u32 + 1)]);
            truth[(y * 200 + x) * 4..][..4].copy_from_slice(&(step as u32 + 1).to_ne_bytes());
            let (mut pixels, stale) = pool.take(200, 130, 800);
            let dirty = copy_composited(&data, 800, 200, Some(&previous), &stale, Arc::get_mut(&mut pixels).unwrap()).unwrap();
            assert!(*pixels == truth, "picture {step}");
            buffers.insert(pixels.as_ptr());
            pool.changed(&dirty);
            pool.keep(std::mem::replace(&mut previous, Arc::clone(&pixels)), dirty.clone());
            mailbox.publish(pixels, 200, 130, 800, dirty);
            // The game takes two of three pictures, and copies only what it is told.
            if step % 3 == 2 {
                continue;
            }
            let view = mailbox.acquire().unwrap();
            assert_eq!(view.base, version);
            version = view.counter;
            // SAFETY: `view` is what the mailbox holds until the next acquire.
            let (rects, from) = unsafe {
                (std::slice::from_raw_parts(view.dirty, view.dirty_count), std::slice::from_raw_parts(view.pixels, view.length))
            };
            for rect in rects {
                for line in rect.y as usize..(rect.y + rect.height) as usize {
                    let span = (line * 200 + rect.x as usize) * 4..(line * 200 + (rect.x + rect.width) as usize) * 4;
                    shown[span.clone()].copy_from_slice(&from[span]);
                }
            }
            assert!(shown == truth, "what the game shows at picture {step}");
        }
        assert!(buffers.len() <= BufferPool::LIMIT + 1, "{} buffers", buffers.len());
    }

    #[test]
    fn a_capture_is_aimed_at_the_games_next_frame_only_when_it_would_otherwise_be_wasted() {
        let ms = Duration::from_millis;
        // 60 ms game frames, 24 ms captures, the last capture was a frame ago.
        assert!(!pace_open(ms(10), ms(70), ms(60), ms(24)), "a capture now would finish 26 ms early");
        assert!(pace_open(ms(30), ms(70), ms(60), ms(24)), "30 + 24 + margin reaches the next frame");
        // Already captured since the game last took a frame: the game would never see a second one.
        assert!(!pace_open(ms(50), ms(20), ms(60), ms(24)));
        // A game that outruns the capture, an unknown game, one too slow to aim at, one that stopped.
        assert!(pace_open(ms(0), ms(0), ms(16), ms(24)));
        assert!(pace_open(ms(0), ms(0), Duration::ZERO, ms(24)));
        assert!(pace_open(ms(0), ms(0), ms(500), ms(24)));
        assert!(pace_open(ms(130), ms(20), ms(60), ms(24)));
    }

    #[test]
    fn the_mailbox_learns_how_long_the_games_frames_take() {
        let mailbox = Mailbox::default();
        assert_eq!(mailbox.game_pacing().1, Duration::ZERO, "nothing learned before two frames");
        // The clock starts here, and microsecond 0 stands for "none yet", as a time and as a length.
        std::thread::sleep(Duration::from_millis(1));
        mailbox.acquire();
        std::thread::sleep(Duration::from_millis(1));
        mailbox.acquire();
        let first = mailbox.game_pacing().1;
        std::thread::sleep(Duration::from_millis(30));
        mailbox.acquire();
        let (since, average) = mailbox.game_pacing();
        assert!(first < Duration::from_millis(5), "back-to-back acquires are fast: {first:?}");
        assert!(average > first && average < Duration::from_millis(30), "average moves toward the gap: {average:?}");
        assert!(since < Duration::from_millis(5));
    }

    #[test]
    fn startup_timeout_does_not_wait_for_an_unresponsive_worker() {
        let (release, blocked) = channel::<()>();
        let worker = std::thread::spawn(move || { let _ = blocked.recv(); });
        let (finished, result) = channel();
        let cancelling = std::thread::spawn(move || {
            let shared = Shared::default();
            cancel_startup(&shared, worker);
            let stopped = matches!(shared.take_command(), Some(Command::Stop));
            let _ = finished.send((shared.failed.load(Ordering::Acquire), stopped));
        });
        let observed = result.recv_timeout(Duration::from_millis(250));
        let _ = release.send(());
        cancelling.join().unwrap();
        assert_eq!(observed, Ok((true, true)), "timeout must return and request shutdown before the worker responds");
    }

    #[test]
    fn a_page_that_stopped_is_polled_slowly_and_one_that_has_not_is_not() {
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.wake(base);
        assert_eq!(
            cadence.wait(base + Duration::from_millis(249)),
            BUSY_INTERVAL,
            "a page still inside its own frame time is polled at the page's own rate"
        );
        assert_eq!(
            cadence.wait(base + IDLE_INTERVAL),
            IDLE_INTERVAL,
            "a page that has shown nothing for 250 ms is polled at the idle rate, and still polled"
        );
    }

    #[test]
    fn one_identical_answer_does_not_delay_a_page_that_is_still_painting() {
        // The measured defect. An animating page answers identically whenever two asks land inside
        // one of its frames, and counting that as idleness doubled the wait to 32 ms immediately — a
        // hole wider than the frame it was pacing, and past `2T` for the game presents AC-2 measures
        // against. A page that changed 17 ms ago is not idle, whatever this one answer says.
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.wake(base);
        cadence.requested(base);
        cadence.settled(base + Duration::from_millis(17), false);
        assert!(
            !cadence.due(base + Duration::from_millis(32)),
            "an unchanged answer from a page that just moved waits one page frame, not two"
        );
        assert!(cadence.due(base + Duration::from_millis(33)));
    }

    #[test]
    fn a_capture_is_paced_from_its_request_not_its_answer() {
        // A 14 ms round trip against the page's own 16 ms frame. The next ask must be due one frame
        // after the request, not one interval after the answer (14 + 16 = 30 ms, ~33 fps).
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.requested(base);
        cadence.settled(base + Duration::from_millis(14), true);
        assert!(!cadence.due(base + Duration::from_millis(15)));
        assert!(
            cadence.due(base + Duration::from_millis(16)),
            "the next capture is due one page frame after the request, not after the answer"
        );
    }

    #[test]
    fn a_wake_during_an_in_flight_request_is_not_lost() {
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.requested(base);
        // The game posts while the snapshot is out: urgent, so the backoff must not swallow it.
        cadence.wake(base + Duration::from_millis(2));
        cadence.settled(base + Duration::from_millis(14), false);
        assert!(
            cadence.due(base + Duration::from_millis(14)),
            "the change the game just made is captured now, not after an idle poll"
        );
    }

    #[test]
    fn an_unchanged_page_still_backs_off_to_the_idle_poll() {
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.requested(base);
        // One page frame after an unchanged answer while the page is still warm...
        cadence.settled(base + Duration::from_millis(4), false);
        assert!(!cadence.due(base + Duration::from_millis(19)));
        assert!(cadence.due(base + Duration::from_millis(20)));
        // ...and the slow poll once it has been quiet for the idle interval, which is the same
        // quarter second the old chain of doublings (16+32+64+128) took to reach.
        cadence.requested(base + Duration::from_millis(20));
        cadence.settled(base + Duration::from_millis(300), false);
        assert!(!cadence.due(base + Duration::from_millis(549)));
        assert!(
            cadence.due(base + Duration::from_millis(550)),
            "an idle page waits the idle interval from the completion"
        );
    }

    #[test]
    fn a_request_consumes_the_wake_it_was_asked_for() {
        // A wake served by a request that immediately follows must not leave a second urgent ask
        // behind, or every game post would buy two captures instead of one.
        let base = Instant::now();
        let mut cadence = Cadence::new(base);
        cadence.wake(base);
        cadence.requested(base);
        assert!(!cadence.wake_pending);
        assert!(!cadence.due(base + Duration::from_millis(15)));
    }

    #[test]
    fn the_mailbox_keeps_one_frame_and_counts_every_publication() {
        let mailbox = Mailbox::default();
        assert_eq!(mailbox.published(), 0);
        assert!(mailbox.acquire().is_none());
        mailbox.publish(Arc::new(vec![1, 2, 3, 4]), 1, 1, 4, Tiles::new(1, 1, true));
        mailbox.publish(Arc::new(vec![5, 6, 7, 8]), 1, 1, 4, Tiles::new(1, 1, true));
        assert_eq!(mailbox.published(), 2, "every published frame is counted");
        let first = mailbox.acquire().expect("a frame is retained");
        assert_eq!(first.counter, 2, "latest wins");
        unsafe {
            assert_eq!(*first.pixels, 5);
        }
        // Nothing newer: the game keeps the frame it has rather than drawing nothing.
        let again = mailbox.acquire().expect("the held frame survives");
        assert_eq!(again.counter, 2);
        mailbox.release();
        assert!(mailbox.acquire().is_none());
    }

    #[test]
    fn a_frame_carries_its_own_geometry_and_not_the_requested_size() {
        let mailbox = Mailbox::default();
        mailbox.publish(Arc::new(vec![0; 8 * 2 * 4]), 8, 2, 32, Tiles::new(8, 2, true));
        let frame = mailbox.acquire().expect("a frame is retained");
        assert_eq!((frame.width, frame.height, frame.stride), (8, 2, 32));
    }

    #[test]
    fn the_mailbox_advances_while_the_reader_is_blocked() {
        // What AC-4 asserts, at the mechanism: the web view's thread keeps publishing while the
        // game thread is not running, so a stalled game finds a newer frame than it left behind and
        // finds exactly one of them. The pre-change wiring fed this mailbox *from* the frame loop,
        // where the counter could only move when the loop did — the three turns in thirty-eight
        // seconds the PRD measured, which is why that feeding path is deleted rather than tuned.
        let mailbox = std::sync::Arc::new(Mailbox::default());
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let publisher = {
            let mailbox = std::sync::Arc::clone(&mailbox);
            let stop = std::sync::Arc::clone(&stop);
            std::thread::spawn(move || {
                let mut value = 0u8;
                while !stop.load(Ordering::Acquire) {
                    mailbox.publish(std::sync::Arc::new(vec![value; 4]), 1, 1, 4, Tiles::new(1, 1, true));
                    value = value.wrapping_add(1);
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            })
        };

        // The game thread: blocked for two seconds, holding nothing.
        std::thread::sleep(std::time::Duration::from_millis(2_000));
        let after_stall = mailbox.acquire().expect("a frame is waiting after the stall");
        assert!(
            after_stall.counter >= 20,
            "the counter must have advanced across the stall, got {}",
            after_stall.counter
        );
        assert_eq!(
            after_stall.counter,
            mailbox.published(),
            "the reader takes the newest frame, not the oldest one still lying around"
        );

        // Nothing was queued behind it: the mailbox kept moving while the reader held one, and a
        // release-then-read lands on a newer frame rather than working through a backlog.
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(
            mailbox.published() > after_stall.counter,
            "the mailbox must keep moving while the reader holds a frame"
        );
        mailbox.release();
        let newest = mailbox.acquire().expect("a frame is retained");
        assert!(newest.counter > after_stall.counter);
        assert_eq!(newest.counter, mailbox.published());

        stop.store(true, Ordering::Release);
        publisher.join().expect("publisher");
    }

    /// The web thread sleeps in its main loop between two timer ticks. A command must end that sleep.
    #[test]
    fn a_command_wakes_the_web_thread_once_until_it_is_served() {
        let shared = Arc::new(Shared::default());
        let context = gtk::glib::MainContext::default();
        for _ in 0..2 {
            assert!(!context.pending());
            shared.send(Command::Post("first".to_string()));
            shared.send(Command::Post("second".to_string()));
            assert!(context.iteration(false), "nothing woke the main loop");
            assert!(!context.pending(), "one wake serves the whole queue");
        }
    }

    #[test]
    fn commands_from_the_game_arrive_in_order() {
        let shared = Shared::default();
        shared.push_command(Command::Post("first".to_string()));
        shared.push_command(Command::Resize {
            width: 640,
            height: 480,
        });
        match shared.take_command() {
            Some(Command::Post(frame)) => assert_eq!(frame, "first"),
            _ => panic!("the oldest command is served first"),
        }
        match shared.take_command() {
            Some(Command::Resize { width, height }) => assert_eq!((width, height), (640, 480)),
            _ => panic!("the queue keeps its order"),
        }
        assert!(shared.take_command().is_none());
    }

    fn pointer_move(nx: f32) -> Command {
        Command::Pointer {
            kind: "pointermove".to_string(),
            nx,
            ny: 0.0,
            buttons: 0,
            pointer_id: 1,
        }
    }

    fn take_move(shared: &Shared) -> f32 {
        match shared.take_command() {
            Some(Command::Pointer { kind, nx, .. }) => {
                assert_eq!(kind, "pointermove");
                nx
            }
            _ => panic!("expected a pending pointermove"),
        }
    }

    #[test]
    fn consecutive_moves_collapse_to_the_newest_but_never_across_another_command() {
        let shared = Shared::default();
        shared.push_command(pointer_move(0.1));
        shared.push_command(pointer_move(0.2));
        shared.push_command(pointer_move(0.3));
        assert_eq!(take_move(&shared), 0.3, "three moves leave the newest");
        assert!(shared.take_command().is_none());

        // A move queued before a press stays in front of it: collapsing it would reorder the press
        // ahead of a position the page had already been told about.
        shared.push_command(pointer_move(0.1));
        shared.push_command(Command::Pointer {
            kind: "pointerdown".to_string(),
            nx: 0.1,
            ny: 0.0,
            buttons: 1,
            pointer_id: 1,
        });
        shared.push_command(pointer_move(0.2));
        shared.push_command(pointer_move(0.3));
        assert_eq!(take_move(&shared), 0.1, "the move before the press is kept");
        match shared.take_command() {
            Some(Command::Pointer { kind, .. }) => assert_eq!(kind, "pointerdown"),
            _ => panic!("the press follows the move it was queued after"),
        }
        assert_eq!(take_move(&shared), 0.3, "moves after the press collapse together");
        assert!(shared.take_command().is_none());

        // Any non-move command between two moves breaks the collapse as well.
        shared.push_command(pointer_move(0.1));
        shared.push_command(Command::Post("state".to_string()));
        shared.push_command(pointer_move(0.2));
        assert_eq!(take_move(&shared), 0.1);
        match shared.take_command() {
            Some(Command::Post(frame)) => assert_eq!(frame, "state"),
            _ => panic!("the post keeps its place"),
        }
        assert_eq!(take_move(&shared), 0.2);
        assert!(shared.take_command().is_none());
    }

    #[test]
    fn page_frames_are_served_oldest_first() {
        let shared = Shared::default();
        shared.push_inbound("a".to_string());
        shared.push_inbound("b".to_string());
        assert_eq!(shared.take_inbound().as_deref(), Some("a"));
        assert_eq!(shared.take_inbound().as_deref(), Some("b"));
        assert_eq!(shared.take_inbound(), None);
    }

    #[test]
    fn a_url_scheme_path_resolves_inside_the_staged_ui() {
        assert_eq!(content_type("assets/index.js"), "text/javascript; charset=utf-8");
        assert_eq!(content_type("index.html"), "text/html; charset=utf-8");
        assert_eq!(content_type("thing.unknown"), "application/octet-stream");
        assert_eq!(byte_range("bytes=2-", 10), Some((2, 9)));
        assert_eq!(byte_range("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(byte_range("bytes=2-99", 10), Some((2, 9)));
        assert_eq!(byte_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(byte_range("bytes=10-", 10), None);
        assert_eq!(byte_range("items=1-2", 10), None);
    }

    #[test]
    fn a_frame_with_a_quote_or_newline_cannot_end_the_script_it_is_embedded_in() {
        assert_eq!(serde_frame("a\"b"), "\"a\\\"b\"");
        assert_eq!(serde_frame("a\nb"), "\"a\\nb\"");
        assert_eq!(serde_frame("plain"), "\"plain\"");
    }

    #[test]
    fn the_scan_says_unchanged_only_for_byte_identical_pixels() {
        let frame = vec![1u8, 2, 3, 4, 5, 6, 7, 8];
        let mut buffer = Vec::new();
        assert!(
            copy_and_compare(&frame, 4, Some(frame.as_slice()), &mut buffer),
            "a frame equal to the previous one is unchanged"
        );
        assert_eq!(buffer, frame, "the copy is the whole frame either way");

        let mut changed = frame.clone();
        changed[4] = 9;
        assert!(
            !copy_and_compare(&changed, 4, Some(frame.as_slice()), &mut buffer),
            "one differing byte anywhere makes the frame changed"
        );
        assert_eq!(buffer, changed, "a changed frame is copied in full");
    }

    #[test]
    fn a_previous_frame_of_another_size_is_never_unchanged() {
        // A resize: the old buffer's length differs, which must publish, not back off.
        let mut buffer = Vec::new();
        let frame = vec![0u8; 8];
        assert!(!copy_and_compare(&frame, 4, Some(&[0u8; 4]), &mut buffer));
        assert!(!copy_and_compare(&frame, 4, None, &mut buffer));
        assert_eq!(buffer, frame);
    }
}
