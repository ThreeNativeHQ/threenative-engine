//! CSS UI for the native host, with no WebView and no second engine.
//!
//! **What this is.** A CSS + HTML UI layer the game writes once and runs unchanged on the
//! browser and on a native host: `src/ui/` is still Tailwind markup, and the host still gets an
//! RGBA buffer it can hand to the renderer it already owns. Layout, cascade and hit testing come
//! from [`blitz_dom`] (Stylo + Taffy); painting comes from `vello_cpu`, which is CPU-only — so
//! this crate runs headless, in a unit test, with no window and no GPU.
//!
//! **What this is not.** There is no WebView, no Chromium, no JavaScript engine and no scene IR.
//! The 3D scene never enters here and this crate never learns what is in it: the host passes in
//! pixels-sized CSS and reads back pixels plus `{"type":…,"id":…}` events. Nothing here is
//! exposed to game code — game code never links this, calls it, or names it. The engine's
//! contract with the host is the C ABI in [`abi`]; [`CssUi`] is the same implementation behind a
//! Rust signature so it can be tested without a process boundary.
//!
//! **Scope of this slice.** Static document construction from JSON mutation batches, pointer and
//! keyboard input (`click`, focus traversal, activation, wheel scrolling), hover and focus state,
//! CSS transitions and the environment media queries a device answers (`prefers-color-scheme`,
//! `prefers-reduced-motion`, `(hover: …)`). No text editing, no `<input>`, no scrolling by the
//! game. Text is laid out with Parley, from the device's system fonts and from any `@font-face`
//! font or `<img>` the `ui/` directory ships — see [`Assets`].

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use blitz_dom::{
    local_name, ns, BaseDocument, Document, DocumentConfig, EventDriver, EventHandler, LocalName,
    Node, NodeId, QualName,
};
use blitz_traits::events::{
    BlitzPointerEvent, BlitzPointerId, DomEvent, DomEventData, EventState, MouseEventButton,
    MouseEventButtons, PointerCoords, PointerDetails, UiEvent,
};
use blitz_traits::net::{Bytes, NetHandler, NetProvider, Request, Url};
use blitz_traits::shell::{ColorScheme, ShellProvider, Viewport};
use serde_json::Value;

pub mod abi;

/// Pinned dependency versions, reported by `tn_css_ui_backend` so a playtest can prove which
/// engine produced a frame.
pub const BLITZ_DOM_VERSION: &str = "0.3.0-beta.2";
pub const BLITZ_PAINT_VERSION: &str = "0.3.0-beta.2";
pub const BLITZ_TRAITS_VERSION: &str = "0.3.0-beta.2";
pub const ANYRENDER_VERSION: &str = "0.13.0";
pub const ANYRENDER_VELLO_CPU_VERSION: &str = "0.17.0";
pub const PARLEY_VERSION: &str = "0.11.1";

/// The caller-chosen id of the `<body>` container. Every other node gets an id from the host.
pub const BODY_ID: u32 = 0;

/// Outbound event queue bound. A UI that outruns the host's event drain loses the oldest events
/// rather than growing without limit; [`CssUi::dropped_events`] reports how many.
pub const EVENT_QUEUE_CAP: usize = 256;

/// Largest frame dimension `vello_cpu` accepts (its painter takes `u16`).
const MAX_DIMENSION: u32 = 65_535;

/// The element tags a `create` op may name. Deliberately a closed list: this is a HUD, not a
/// browser, and every tag here is one a game UI can build a panel out of.
const TAGS: &[&str] = &[
    "div", "section", "aside", "header", "footer", "main", "nav", "article", "h1", "h2", "h3",
    "h4", "h5", "h6", "p", "span", "button", "canvas", "img", "ul", "ol", "li", "a", "label",
    "strong", "em", "b", "i", "small", "dl", "dt", "dd", "output", "kbd", "br",
    // A scoreboard, an inventory grid and a stats page are tables, and blitz-dom lays them out
    // (`layout/table.rs`); refusing the tag made a whole Tailwind layout family unmeasurable rather
    // than unsupported. PRD-848 is what proves the layout, so the tag is allowed and the fixtures
    // decide whether it is right.
    "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
    // The controls a HUD settings panel needs, and the only elements an `accent-*`, `caret-*`,
    // `appearance-*`, `field-sizing-*` or `resize-*` utility can apply to. What they *paint* is
    // PRD-851's subject; refusing the tag would make the question unaskable.
    "fieldset", "legend", "dialog", "input", "textarea", "select", "option", "details", "summary",
];

const VECTOR_TAGS: &[&str] = &[
    "svg",
    "defs",
    "linearGradient",
    "stop",
    "clipPath",
    "filter",
    "feGaussianBlur",
    "g",
    "title",
    "text",
    "path",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "rect",
];
const VECTOR_ATTRS: &[&str] = &[
    "offset",
    "stop-color",
    "clip-path",
    "vector-effect",
    "dominant-baseline",
    "viewBox",
    "preserveAspectRatio",
    "filter",
    "stdDeviation",
    "points",
    "d",
    "fill",
    "stroke",
    "opacity",
    "width",
    "height",
    "x",
    "x1",
    "x2",
    "y",
    "y1",
    "y2",
    "r",
    "cx",
    "cy",
    "rx",
    "ry",
    "transform",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-width",
    "text-anchor",
    "font-size",
    "font-weight",
    "fill-rule",
    "stroke-opacity",
    "fill-opacity",
    "stroke-dasharray",
    "stroke-dashoffset",
];

/// The attribute names an `attr` op may set, besides any `data-*` or `aria-*`. Everything else
/// is rejected: an arbitrary attribute name is a selector surface this slice does not model.
const ATTRS: &[&str] = &[
    "class",
    "id",
    "style",
    "role",
    "disabled",
    "type",
    "src",
    "alt",
    "tabindex",
    "autofocus",
    "title",
    "for",
    "value",
    "min",
    "max",
    "step",
    // Boolean attributes a selector matches on: `:inert` and `:checked` are ordinary state a game's
    // UI sets, and `checked` is what a staged control is in for `peer-checked:`/`has-[:checked]`.
    "inert",
    "checked",
    "selected",
    "open",
    // The document's direction, which a UI sets on a region for RTL languages.
    "dir",
    "lang",
];

/// The events a `listen` op may name.
const EVENTS: &[&str] = &[
    "click",
    "change",
    "pointerdown",
    "pointerup",
    "pointerenter",
    "pointerleave",
    "focus",
    "blur",
];

/// The scheme every relative `url()` in a `ui/` document resolves against. Blitz has no base URL
/// of its own worth using — the default is a `data:` document, and resolving anything relative
/// against one panics — and a real one would invite a `file://` fetch. This scheme cannot be
/// fetched by anything but [`Assets`], which only knows the directory the game packaged.
const ASSET_SCHEME: &str = "tncss";
/// The base [`ASSET_SCHEME`] URL: `url(x.png)` becomes `tncss://ui/x.png`, whose one path segment
/// is the file name.
const BASE_URL: &str = "tncss://ui/";

/// What a `ui/` directory ships beside its stylesheets: fonts and images, by extension. These are
/// the two things a CSS `url()` (or an `<img src>`) can name, and the only two this crate serves.
const ASSET_EXTENSIONS: &[&str] = &[
    "ttf", "otf", "woff", "woff2", "png", "jpg", "jpeg", "webp", "gif",
];

/// The packaged `ui/` directory, as the one source of bytes a `url()` can reach.
///
/// Blitz resolves every reference against [`BASE_URL`] before asking, so a reference is either one
/// name in `files` or nothing: our own scheme, exactly one path segment, no `..`, no `http(s)`,
/// nothing outside the directory. A reference that is none of those is recorded by name in
/// `failures`, because the one failure a screenshot cannot show is a `@font-face` that silently
/// fell back to a system face and a HUD that shipped the wrong words at the right size.
#[derive(Default)]
struct Assets {
    inner: Mutex<AssetsDir>,
}

#[derive(Default)]
struct AssetsDir {
    /// File name -> path in the packaged directory.
    files: HashMap<String, PathBuf>,
    /// Named reasons a reference resolved to nothing, in the order they were asked for.
    failures: Vec<String>,
}

impl Assets {
    /// Index every file of `names` in `root` as servable.
    fn register(&self, root: &Path, names: &[String]) {
        let mut inner = self.inner.lock().expect("assets lock");
        inner.files = names
            .iter()
            .map(|name| (name.clone(), root.join(name)))
            .collect();
        inner.failures.clear();
    }

    /// The file `url` names, or the named reason it names none.
    fn lookup(&self, url: &Url) -> Result<PathBuf, String> {
        if url.scheme() != ASSET_SCHEME {
            return Err(format!("asset {url} is not a file in the ui directory"));
        }
        // One segment, optionally behind Vite's own `assets/` directory: `tncss://ui/x.png` and
        // `tncss://ui/assets/x.png` (what an image imported from JSX is emitted as) resolve, and so
        // does nothing that climbed out of the directory (`../` lands on the host, any other
        // deeper path has more segments).
        let Some(mut segments) = url.path_segments() else {
            return Err(format!("asset {url} is not a file in the ui directory"));
        };
        let Some(name) = segments.next_back().filter(|name| !name.is_empty()) else {
            return Err(format!("asset {url} names no file"));
        };
        match segments.next() {
            None => {}
            Some("assets") if segments.next().is_none() => {}
            Some(_) => return Err(format!("asset {url} leaves the ui directory")),
        }
        self.inner
            .lock()
            .expect("assets lock")
            .files
            .get(name)
            .cloned()
            .ok_or_else(|| format!("asset {url} is not a file in the ui directory"))
    }

    /// Reject a reference the `ui/` directory cannot answer, before a batch applies anything. `data:`
    /// carries its own bytes and `#fragment` names none, so neither needs a file.
    fn require(&self, reference: &str) -> Result<(), String> {
        if reference.starts_with("data:") || reference.starts_with('#') {
            return Ok(());
        }
        // Resolved the way blitz will, so one rule covers `x.png`, `./x.png` and `../x.png`.
        let Ok(url) = Url::parse(BASE_URL).and_then(|base| base.join(reference)) else {
            return Err(format!(
                "src \"{reference}\" is not a file in the ui directory"
            ));
        };
        self.lookup(&url)
            .map(|_| ())
            .map_err(|_| format!("src \"{reference}\" is not a file in the ui directory"))
    }

    fn fail(&self, message: String) {
        self.inner
            .lock()
            .expect("assets lock")
            .failures
            .push(message);
    }

    /// Take the named failures since the last call, so one is reported once.
    fn take_failures(&self) -> Vec<String> {
        std::mem::take(&mut self.inner.lock().expect("assets lock").failures)
    }
}

impl NetProvider for Assets {
    fn fetch(&self, _doc_id: usize, request: Request, handler: Box<dyn NetHandler>) {
        let url = request.url;
        // A `data:` URI carries its own bytes, and blitz 0.3 does not decode it itself once a net
        // provider is installed: an `<img src="data:...">` painted nothing. Vite inlines every asset
        // under 4 KiB as exactly such a URI, so a small icon imported from JSX arrives this way.
        if url.scheme() == "data" {
            let resolved = url.as_str().to_string();
            let decoded = data_url::DataUrl::process(&resolved)
                .map_err(|e| format!("data URI is malformed: {e}"))
                .and_then(|data| {
                    data.decode_to_vec()
                        .map(|(bytes, _fragment)| bytes)
                        .map_err(|e| format!("data URI is not decodable: {e}"))
                });
            match decoded {
                Ok(bytes) => handler.bytes(resolved, Bytes::from(bytes)),
                Err(reason) => self.fail(reason),
            }
            return;
        }
        // A `#fragment` names no file: there is nothing here to report as missing.
        if url.fragment().is_some() {
            return;
        }
        let resolved = url.as_str().to_string();
        let file = match self.lookup(&url) {
            Ok(file) => file,
            Err(reason) => return self.fail(reason),
        };
        match std::fs::read(&file) {
            Ok(bytes) => handler.bytes(resolved, Bytes::from(bytes)),
            Err(e) => self.fail(format!("asset {}: {e}", file.display())),
        }
    }
}

/// Blitz asks for a repaint through the shell seam whenever anything it considers visual changed
/// — a mutation, a hover change, an active-state change. This turns that into the one flag
/// `render` needs, instead of guessing which internal state moved.
#[derive(Default)]
struct Redraw {
    requested: AtomicBool,
}

impl ShellProvider for Redraw {
    fn request_redraw(&self) {
        self.requested.store(true, Ordering::Relaxed);
    }
}

// ---------------------------------------------------------------------------------------------
// Mutation batches
// ---------------------------------------------------------------------------------------------

#[derive(Debug)]
struct Batch {
    ops: Vec<Op>,
}

/// One mutation batch, parsed by hand: `serde_json` is the reader, and `serde` as a derive
/// dependency would be a second crate for ten struct shapes. An unknown op name fails here, and
/// an unknown tag, attribute, event or id fails in [`CssUi::validate`] — both before anything is
/// applied, so a bad batch can never half-apply.
#[derive(Debug)]
enum Op {
    Create {
        id: u32,
        tag: String,
    },
    Text {
        id: u32,
        text: String,
    },
    SetText {
        id: u32,
        text: String,
    },
    Append {
        parent: u32,
        child: u32,
    },
    InsertBefore {
        parent: u32,
        child: u32,
        before: u32,
    },
    Remove {
        id: u32,
    },
    Attr {
        id: u32,
        name: String,
        value: Option<String>,
    },
    Sheet {
        key: String,
        css: String,
    },
    Listen {
        id: u32,
        event: String,
    },
    Viewport {
        width: u32,
        height: u32,
        scale: f32,
    },
}

impl Op {
    /// Names the op in every error message, so a rejected batch says which op it was.
    fn name(&self) -> &'static str {
        match self {
            Op::Create { .. } => "create",
            Op::Text { .. } => "text",
            Op::SetText { .. } => "setText",
            Op::Append { .. } => "append",
            Op::InsertBefore { .. } => "insertBefore",
            Op::Remove { .. } => "remove",
            Op::Attr { .. } => "attr",
            Op::Sheet { .. } => "sheet",
            Op::Listen { .. } => "listen",
            Op::Viewport { .. } => "viewport",
        }
    }
}

/// The frame type this engine owns. The UI bridge is one channel shared with the game's own state
/// frames, so a frame that names another type is not a malformed batch — it is not for this engine.
const CSS_FRAME_TYPE: &str = "tn:css";

fn parse_batch(json: &str) -> Result<Option<Batch>, String> {
    let value: Value = serde_json::from_str(json).map_err(|e| format!("batch: {e}"))?;
    if value
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind != CSS_FRAME_TYPE)
    {
        return Ok(None);
    }
    let ops = value
        .get("ops")
        .and_then(Value::as_array)
        .ok_or_else(|| "batch: missing \"ops\" array".to_string())?;
    Ok(Some(Batch {
        ops: ops.iter().map(parse_op).collect::<Result<_, _>>()?,
    }))
}

fn parse_op(value: &Value) -> Result<Op, String> {
    let name = value
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| "batch: op without a name".to_string())?;
    let bad = |what: &str| format!("{name}: {what}");
    let num = |key: &str| -> Result<u32, String> {
        value
            .get(key)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .ok_or_else(|| bad(&format!("{key} is not a node id")))
    };
    let text = |key: &str| -> Result<String, String> {
        value
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| bad(&format!("{key} is not a string")))
    };
    // `attr` is the one op whose `value` may legitimately be absent: that means "remove it".
    let maybe_text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    Ok(match name {
        "create" => Op::Create {
            id: num("id")?,
            tag: text("tag")?,
        },
        "text" => Op::Text {
            id: num("id")?,
            text: text("text")?,
        },
        "setText" => Op::SetText {
            id: num("id")?,
            text: text("text")?,
        },
        "append" => Op::Append {
            parent: num("parent")?,
            child: num("child")?,
        },
        "insertBefore" => Op::InsertBefore {
            parent: num("parent")?,
            child: num("child")?,
            before: num("before")?,
        },
        "remove" => Op::Remove { id: num("id")? },
        "attr" => Op::Attr {
            id: num("id")?,
            name: text("name")?,
            value: maybe_text("value"),
        },
        "sheet" => Op::Sheet {
            key: text("key")?,
            css: text("css")?,
        },
        "listen" => Op::Listen {
            id: num("id")?,
            event: text("event")?,
        },
        "viewport" => Op::Viewport {
            width: num("width")?,
            height: num("height")?,
            scale: value
                .get("scale")
                .and_then(Value::as_f64)
                .ok_or_else(|| bad("scale is not a number"))? as f32,
        },
        other => return Err(format!("batch: unknown op \"{other}\"")),
    })
}

// ---------------------------------------------------------------------------------------------
// CssUi
// ---------------------------------------------------------------------------------------------

/// A document plus everything the host needs to drive it. No globals, no threads: one instance
/// is owned by the caller and used from the game thread.
pub struct CssUi {
    doc: BaseDocument,
    head: NodeId,
    /// Caller id -> blitz node id, both directions, kept in step by `bind` and the drop callback
    /// blitz hands back for every node a `remove` frees.
    ids: HashMap<u32, NodeId>,
    callers: HashMap<NodeId, u32>,
    /// Stylesheet key -> its `<style>` node, in first-insertion order. That order is the cascade
    /// order, so replacing a sheet keeps its place.
    sheets: Vec<(String, NodeId)>,
    /// Blitz node id -> the events a caller asked to be told about.
    listeners: HashMap<NodeId, HashSet<&'static str>>,
    width: u32,
    height: u32,
    scale: f32,
    /// The animation clock, in milliseconds. Virtual: the host passes its own frame time, so
    /// this crate has no wall-clock dependency and a test can seek an animation exactly.
    time: f64,
    /// `prefers-color-scheme: dark`.
    dark: bool,
    /// `prefers-reduced-motion: reduce`, which the engine reports to the stylesheet as a media
    /// query (`@media (prefers-reduced-motion: reduce)`), the same way a browser does.
    reduced_motion: bool,
    /// `forced-colors: active`, as the host reported it.
    forced_colors: bool,
    /// `inverted-colors: inverted`, as the host reported it.
    inverted_colors: bool,
    /// Whether the pointer is a finger rather than a mouse: it does not hover, and the device
    /// reports `(hover: none)` and `(pointer: coarse)`.
    touch: bool,
    ua_css: String,
    redraw: Arc<Redraw>,
    assets: Arc<Assets>,
    dirty: bool,
    // The host owns these two anonymous boxes, not the caller's id namespace.
    ranges: HashMap<NodeId, (NodeId, NodeId)>,
    dragging: Option<(NodeId, f64)>,
    canvas_drag: Option<(NodeId, u32)>,
    selects: HashSet<NodeId>,
    open_select: Option<(NodeId, NodeId)>,
    pressed_select: Option<NodeId>,
    counter: u64,
    event_dispatch: u64,
    pixels: Vec<u8>,
    backdrop_source: Option<extern "C" fn(*mut u8, usize) -> i32>,
    sampled_backdrop: bool,
    frame: (u32, u32),
    out: VecDeque<String>,
    dropped: u64,
}

impl CssUi {
    /// An empty document — `html > head + body`, where the body is [`BODY_ID`]. `width` and
    /// `height` are CSS pixels; `scale` is device pixels per CSS pixel.
    pub fn new(width: u32, height: u32, scale: f32) -> Result<Self, String> {
        let scale = if scale > 0.0 { scale } else { 1.0 };
        check_frame_size(width, height, scale)?;

        let redraw = Arc::new(Redraw::default());
        // The packaged `ui/` directory is the document's only source of bytes: the system font
        // context still backs every family the game did not ship, but a `@font-face` url and an
        // `<img src>` resolve here or nowhere.
        let assets = Arc::new(Assets::default());
        let mut doc = BaseDocument::new(DocumentConfig {
            viewport: Some(Viewport::new(
                (width as f32 * scale) as u32,
                (height as f32 * scale) as u32,
                scale,
                ColorScheme::Light,
            )),
            base_url: Some(BASE_URL.to_string()),
            font_ctx: Some(parley::FontContext::new()),
            shell_provider: Some(redraw.clone()),
            net_provider: Some(assets.clone()),
            ..Default::default()
        });

        // Blitz's own user-agent sheet is Gecko's; this one is Chromium's, for the tags this
        // crate allows. It is added after that sheet, so at equal specificity it wins, and only
        // where the two really disagree — every rule here is one the browser oracle caught
        // (`ua-defaults` and `state-selectors-and-environment` in
        // `examples/native-css-hud/corpus`). Chromium sizes form controls with the border box
        // (https://html.spec.whatwg.org/#form-controls); Gecko's sheet leaves them content-box,
        // which is 12px of width and 2px of height on a button with `padding: 1px 6px`.
        doc.add_user_agent_stylesheet(UA_CSS);

        let (head, body) = {
            let mut m = doc.mutate();
            let root = m.doc.root_node().id;
            let html = m.create_element(qual("html"), vec![]);
            let head = m.create_element(qual("head"), vec![]);
            let body = m.create_element(qual("body"), vec![]);
            m.append_children(root, &[html]);
            m.append_children(html, &[head, body]);
            (head, body)
        };

        let mut ui = Self {
            doc,
            head,
            ids: HashMap::new(),
            callers: HashMap::new(),
            sheets: Vec::new(),
            listeners: HashMap::new(),
            width,
            height,
            scale,
            time: 0.0,
            dark: false,
            reduced_motion: false,
            forced_colors: false,
            inverted_colors: false,
            touch: false,
            ua_css: String::new(),
            redraw,
            assets,
            dirty: true,
            ranges: HashMap::new(),
            dragging: None,
            canvas_drag: None,
            selects: HashSet::new(),
            open_select: None,
            pressed_select: None,
            counter: 0,
            event_dispatch: 0,
            pixels: Vec::new(),
            backdrop_source: None,
            sampled_backdrop: false,
            frame: (0, 0),
            out: VecDeque::new(),
            dropped: 0,
        };
        ui.bind(BODY_ID, body);
        ui.resize(width, height, scale);
        ui.sync_dirty();
        Ok(ui)
    }

    /// Load the stylesheets in the packaged `stylesheets.json` order (or every `*.css` sorted by
    /// name for a hand-staged directory without a manifest), as one stylesheet each, and register
    /// every font and image beside them so a `url()` naming one resolves without a network. A
    /// missing directory is not an error: a game may ship its styles inside its bundle instead.
    /// The count is how many stylesheets loaded, so a caller can tell an empty directory from a
    /// missing one — a game whose stylesheets never shipped paints an unstyled HUD either way.
    ///
    /// A `url()` naming a file that is not in `root` fails here by name, rather than leaving the
    /// document to fall back to a system font: attach is the one moment the host can still be told
    /// the difference between the HUD it shipped and the one it wanted.
    pub fn load_sheet_dir(&mut self, root: &Path) -> Result<usize, String> {
        let entries = match std::fs::read_dir(root) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(format!("sheet dir {}: {e}", root.display())),
        };
        let mut sheets: Vec<String> = Vec::new();
        let mut assets: Vec<String> = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| format!("sheet dir {}: {e}", root.display()))?;
            let name = entry.file_name().to_string_lossy().into_owned();
            // Case-insensitive: a bundle written on a case-insensitive filesystem can carry
            // `Theme.CSS`, and a file visible on the author's machine must not vanish here. The
            // sort below is on the name as written, so the cascade does not depend on the
            // directory's own order.
            match name.rsplit_once('.').map(|(_, ext)| ext) {
                Some(ext) if ext.eq_ignore_ascii_case("css") => sheets.push(name),
                Some(ext)
                    if ASSET_EXTENSIONS
                        .iter()
                        .any(|known| ext.eq_ignore_ascii_case(known)) =>
                {
                    assets.push(name)
                }
                _ => {}
            }
        }
        sheets.sort();
        let manifest_path = root.join("stylesheets.json");
        match std::fs::read_to_string(&manifest_path) {
            Ok(source) => {
                let invalid = || {
                    format!(
                        "sheet order {}: invalid or missing stylesheet",
                        manifest_path.display()
                    )
                };
                let manifest: serde_json::Value =
                    serde_json::from_str(&source).map_err(|_| invalid())?;
                if manifest["version"].as_u64() != Some(1) {
                    return Err(invalid());
                }
                let names = manifest["stylesheets"].as_array().ok_or_else(invalid)?;
                if names.is_empty() {
                    return Err(invalid());
                }
                let mut ordered = Vec::new();
                for name in names {
                    let name = name.as_str().ok_or_else(invalid)?;
                    if !sheets.iter().any(|file| file == name)
                        || ordered.iter().any(|file| file == name)
                    {
                        return Err(invalid());
                    }
                    ordered.push(name.to_string());
                }
                sheets = ordered;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("sheet order {}: {e}", manifest_path.display())),
        }
        assets.sort();
        // Registered before the sheets, because reading a stylesheet is what asks for its fonts.
        self.assets.register(root, &assets);
        let count = sheets.len();
        for key in sheets {
            let css = std::fs::read_to_string(root.join(&key))
                .map_err(|e| format!("sheet {key}: {e}"))?;
            self.set_sheet(&key, &css);
        }
        let failures = self.assets.take_failures();
        if !failures.is_empty() {
            return Err(failures.join("; "));
        }
        self.sync_dirty();
        Ok(count)
    }

    /// Add or atomically replace one stylesheet, keeping its position in the cascade.
    pub fn set_sheet(&mut self, key: &str, css: &str) {
        // Apply authored WebKit range selectors to the control's internal
        // boxes. The original declarations stay in Stylo's cascade.
        let parts;
        let css = if css.contains("::-webkit-slider-") {
            parts = css
                .replace("::-webkit-slider-runnable-track", " > tn-range-track")
                .replace(
                    "::-webkit-slider-thumb",
                    " > tn-range-track > tn-range-thumb",
                );
            parts.as_str()
        } else {
            css
        };
        if let Some((_, node)) = self.sheets.iter().find(|(k, _)| k == key) {
            let node = *node;
            let mut m = self.doc.mutate();
            m.set_node_text(node, css);
            return;
        }
        let node = self.style_node(css);
        self.sheets.push((key.to_string(), node));
    }

    /// A `<style>` in `<head>` holding `css`. Blitz re-reads a style element whenever its text
    /// changes, which is how a replacement stays atomic.
    fn style_node(&mut self, css: &str) -> NodeId {
        let mut m = self.doc.mutate();
        let style = m.create_element(qual("style"), vec![]);
        let text = m.create_text_node(css);
        m.append_children(style, &[text]);
        m.append_children(self.head, &[style]);
        style
    }

    /// Apply one mutation batch. Either every op in it applies or none does.
    pub fn post(&mut self, batch: &str) -> Result<(), String> {
        let Some(batch) = parse_batch(batch)? else {
            return Ok(());
        };
        self.validate(&batch.ops)?;

        // Sheets and the viewport are independent of the tree, so they go first and keep `post`
        // to a single mutator scope.
        for op in &batch.ops {
            match op {
                Op::Sheet { key, css } => self.set_sheet(key, css),
                Op::Viewport {
                    width,
                    height,
                    scale,
                } => self.resize(*width, *height, *scale),
                _ => {}
            }
        }

        let mut freed: HashSet<NodeId> = HashSet::new();
        let mut changed_ranges = HashSet::new();
        {
            let Self {
                doc,
                ids,
                callers,
                ranges,
                selects,
                listeners,
                ..
            } = self;
            let mut m = doc.mutate();
            for op in &batch.ops {
                match op {
                    Op::Create { id, tag } => {
                        let node = m.create_element(qual(tag), vec![]);
                        if tag == "select" {
                            selects.insert(node);
                        }
                        ids.insert(*id, node);
                        callers.insert(node, *id);
                    }
                    Op::Text { id, text } => {
                        let node = m.create_text_node(text);
                        ids.insert(*id, node);
                        callers.insert(node, *id);
                    }
                    Op::SetText { id, text } => m.set_node_text(ids[id], text),
                    Op::Append { parent, child } => m.append_children(ids[parent], &[ids[child]]),
                    Op::InsertBefore { child, before, .. } => {
                        m.insert_nodes_before(ids[before], &[ids[child]])
                    }
                    Op::Remove { id } => {
                        let node = ids.remove(id).expect("validated");
                        m.remove_and_drop_node_with(node, &mut |dropped| {
                            // `ids` and `callers` are one-to-one, so the caller id of a dropped
                            // node is the one entry to drop — no scan of the whole map per node.
                            if let Some(caller) = callers.remove(&dropped) {
                                ids.remove(&caller);
                            }
                            freed.insert(dropped);
                        });
                    }
                    Op::Attr { id, name, value } => {
                        let node = ids[id];
                        if name == "type"
                            && value.as_deref() == Some("range")
                            && m.doc
                                .get_node(node)
                                .is_some_and(|n| tag_name(n) == local_name!("input"))
                            && !ranges.contains_key(&node)
                        {
                            let track = m.create_element(qual("tn-range-track"), vec![]);
                            let thumb = m.create_element(qual("tn-range-thumb"), vec![]);
                            m.append_children(track, &[thumb]);
                            m.append_children(node, &[track]);
                            ranges.insert(node, (track, thumb));
                        } else if name == "type" && value.as_deref() != Some("range") {
                            if let Some((track, _)) = ranges.remove(&node) {
                                m.remove_and_drop_node_with(track, &mut |_| {});
                            }
                        }
                        if ranges.contains_key(&node)
                            && matches!(name.as_str(), "type" | "value" | "min" | "max" | "step")
                        {
                            changed_ranges.insert(node);
                        }
                        let name = qual_attr(name);
                        match value {
                            Some(value) => m.set_attribute(node, name, value),
                            None => m.clear_attribute(node, name),
                        }
                    }
                    // Handled above, before the mutator exists.
                    Op::Sheet { .. } | Op::Viewport { .. } => {}
                    Op::Listen { id, event } => {
                        let node = ids[id];
                        listeners
                            .entry(node)
                            .or_default()
                            .insert(event_name(event).expect("validated"));
                    }
                }
            }
        }
        // A removed subtree can take listeners with it; keeping them would grow the map for
        // every HUD the game rebuilds.
        self.listeners.retain(|node, _| !freed.contains(node));
        if self
            .canvas_drag
            .is_some_and(|(node, _)| freed.contains(&node))
        {
            self.canvas_drag = None;
        }
        self.selects.retain(|node| !freed.contains(node));
        if let Some((select, _)) = self.open_select {
            if freed.contains(&select) {
                self.open_select = None;
            } else if is_disabled(&self.doc, select) {
                self.close_select();
            }
        }
        self.sync_selects();
        self.ranges.retain(|node, _| !freed.contains(node));
        if self.dragging.is_some_and(|(node, _)| {
            !self.ranges.contains_key(&node) || is_disabled(&self.doc, node)
        }) {
            self.dragging = None;
        }
        for node in changed_ranges {
            self.position_range(node);
        }
        self.fixup_focus();
        for op in &batch.ops {
            if let Op::Attr {
                id,
                name,
                value: Some(_),
            } = op
            {
                if name == "autofocus" && self.focus(*id) {
                    break;
                }
            }
        }
        self.sync_dirty();
        Ok(())
    }

    /// Reject the whole batch before touching the document. Runs a shadow copy of the tree
    /// because ids created earlier in the same batch are legal operands of later ops, and a
    /// `remove` frees a whole subtree, so liveness cannot be checked against the live document.
    fn validate(&self, ops: &[Op]) -> Result<(), String> {
        let mut tree = self.shadow();
        for op in ops {
            let need = |id: u32| -> Result<(), String> {
                if tree.live.contains(&id) {
                    Ok(())
                } else {
                    Err(format!("{}: unknown id {id}", op.name()))
                }
            };
            let fresh = |id: u32| -> Result<(), String> {
                if id == BODY_ID {
                    Err(format!("{}: id {id} is the body", op.name()))
                } else if tree.live.contains(&id) {
                    Err(format!("{}: id {id} already exists", op.name()))
                } else {
                    Ok(())
                }
            };
            match op {
                Op::Create { id, tag } => {
                    if !TAGS.contains(&tag.as_str()) && !VECTOR_TAGS.contains(&tag.as_str()) {
                        return Err(format!("{}: unsupported tag \"{tag}\"", op.name()));
                    }
                    fresh(*id)?;
                    tree.create(*id);
                    tree.record_vector(*id, tag);
                }
                Op::Text { id, .. } => {
                    fresh(*id)?;
                    tree.create(*id);
                    tree.text.insert(*id);
                }
                Op::SetText { id, .. } => {
                    need(*id)?;
                    if !tree.text.contains(id) {
                        return Err("setText: expected text node".into());
                    }
                }
                Op::Append { parent, child } => {
                    need(*parent)?;
                    need(*child)?;
                    if parent == child {
                        return Err(format!("append: id {child} is its own parent"));
                    }
                    tree.validate_vector_child(*parent, *child)?;
                    tree.attach(*parent, *child);
                }
                Op::InsertBefore {
                    parent,
                    child,
                    before,
                } => {
                    need(*parent)?;
                    need(*child)?;
                    need(*before)?;
                    if parent == child {
                        return Err(format!("insertBefore: id {child} is its own parent"));
                    }
                    if !tree.is_child(*parent, *before) {
                        return Err(format!(
                            "insertBefore: id {before} is not a child of id {parent}"
                        ));
                    }
                    tree.validate_vector_child(*parent, *child)?;
                    tree.attach(*parent, *child);
                }
                Op::Remove { id } => {
                    if *id == BODY_ID {
                        return Err("remove: the body cannot be removed".to_string());
                    }
                    need(*id)?;
                    tree.detach(*id);
                }
                Op::Attr { id, name, value } => {
                    need(*id)?;
                    if tree.vector.contains_key(id) {
                        validate_vector_attr(name, value.as_deref())?;
                        if name == "fill"
                            && value.as_deref().is_some_and(|v| v.starts_with("url(#"))
                            && !matches!(
                                tree.vector[id],
                                "path" | "rect" | "circle" | "ellipse" | "polygon"
                            )
                        {
                            return Err("inline svg: gradients require a filled shape".into());
                        }
                        if name == "clip-path" && tree.vector[id] != "g" {
                            return Err("inline svg: clip paths require a group".into());
                        }
                        if name == "clip-path"
                            || (name == "fill"
                                && matches!(
                                    tree.vector[id],
                                    "path" | "rect" | "circle" | "ellipse" | "polygon"
                                ))
                            || (name == "id"
                                && matches!(tree.vector[id], "linearGradient" | "clipPath"))
                        {
                            tree.paint_attrs.remove(id);
                            if let Some(value) = value {
                                if name != "fill" || value.starts_with("url(#") {
                                    tree.paint_attrs.insert(*id, value.clone());
                                }
                            }
                        }
                        if name == "filter" && tree.vector[id] != "g" {
                            return Err("inline svg: filters require a root group".into());
                        }
                        if name == "filter" || (name == "id" && tree.vector[id] == "filter") {
                            tree.filter_attrs.remove(id);
                            if let Some(value) = value {
                                tree.filter_attrs.insert(*id, value.clone());
                            }
                        }
                    } else if !is_allowed_attr(name) {
                        return Err(format!("attr: unsupported attribute \"{name}\""));
                    }
                    // An `<img src>` is resolved as the batch applies, so the only moment to name a
                    // file that is not there is here, where nothing has been touched yet.
                    if name == "src" {
                        if let Some(value) = value {
                            self.assets.require(value)?;
                        }
                    }
                }
                Op::Sheet { key, .. } => {
                    if key.is_empty() {
                        return Err("sheet: empty key".to_string());
                    }
                }
                Op::Listen { id, event } => {
                    need(*id)?;
                    if event_name(event).is_none() {
                        return Err(format!("listen: unsupported event \"{event}\""));
                    }
                }
                Op::Viewport {
                    width,
                    height,
                    scale,
                } => check_frame_size(*width, *height, *scale)?,
            }
        }
        tree.validate_local_paint()?;
        tree.validate_filters()
    }

    /// Resize in CSS pixels, keeping the device scale. Equivalent to a `viewport` op.
    pub fn set_size(&mut self, width: u32, height: u32) -> Result<(), String> {
        let scale = self.scale;
        check_frame_size(width, height, scale)?;
        self.resize(width, height, scale);
        self.sync_dirty();
        Ok(())
    }

    /// Set the viewport and re-apply the root-box sheet `position: fixed` depends on.
    fn resize(&mut self, width: u32, height: u32, scale: f32) {
        if (width, height, scale) == (self.width, self.height, self.scale)
            && !self.ua_css.is_empty()
        {
            return;
        }
        self.width = width;
        self.height = height;
        self.scale = scale;
        // Blitz resolves `position: fixed` against the body's box rather than the viewport (it
        // has no viewport-level containing block). A HUD is almost entirely `position: fixed`
        // panels, so that is fatal rather than cosmetic: the workaround is to make the root
        // boxes exactly the viewport, in CSS pixels, and re-apply this sheet on every resize.
        let css = root_box_css(width, height);
        if !self.ua_css.is_empty() {
            self.doc.remove_user_agent_stylesheet(&self.ua_css);
        }
        self.doc.add_user_agent_stylesheet(&css);
        self.ua_css = css;
        self.doc.set_viewport(Viewport::new(
            (width as f32 * scale) as u32,
            (height as f32 * scale) as u32,
            scale,
            self.color_scheme(),
        ));
        self.dirty = true;
    }

    /// The animation clock, in milliseconds: what CSS transitions and animations are resolved
    /// against. The clock is monotonic — a time before the one already passed is ignored, so a
    /// frame time that goes backwards (a paused clock, a second host frame in the same tick)
    /// cannot rewind an animation that is running. It is the host's own frame time, which is
    /// why this crate reads no wall clock of its own.
    pub fn set_time(&mut self, ms: f64) {
        self.time = self.time.max(ms);
    }

    /// The animation clock, in milliseconds.
    pub fn time(&self) -> f64 {
        self.time
    }

    /// The same clock in the unit Stylo counts animation time in: seconds, since that is what a
    /// CSS duration resolves to (`transition: 200ms` is `0.2`).
    fn animation_seconds(&self) -> f64 {
        self.time / 1000.0
    }

    /// The device the UI is styled for: `dark` drives `prefers-color-scheme`, and
    /// `reduced_motion` drives `prefers-reduced-motion`.
    ///
    /// Both halves are media queries the stylesheet answers on its own: `prefers-color-scheme` and
    /// `prefers-reduced-motion`. The second one is a vendored Stylo hunk rather than an
    /// approximation — Servo's media-feature list had no `prefers-reduced-motion` at all, so
    /// `@media (prefers-reduced-motion: reduce)` and `(no-preference)` both failed to match, which
    /// is exactly what Tailwind's `motion-reduce:` and `motion-safe:` compile to. Nothing else
    /// changes: a stylesheet that asks for reduce and does nothing about it keeps its transitions,
    /// as it does in a browser.
    pub fn set_env(&mut self, dark: bool, reduced_motion: bool) {
        if dark == self.dark && reduced_motion == self.reduced_motion {
            // Nothing the stylesheet can see has changed, so nothing is repainted: a host states its
            // environment more than once and the second statement is not a repaint.
            return;
        }
        self.dark = dark;
        self.reduced_motion = reduced_motion;
        self.doc.set_viewport(Viewport::new(
            (self.width as f32 * self.scale) as u32,
            (self.height as f32 * self.scale) as u32,
            self.scale,
            self.color_scheme(),
        ));
        self.doc.set_reduced_motion(reduced_motion);
        self.dirty = true;
        self.sync_dirty();
    }

    /// The rest of the device's media preferences: `prefers-contrast`, `forced-colors` and
    /// `inverted-colors`, each `None` when the caller has nothing to say about it.
    ///
    /// `contrast` is the CSS keyword (`"more"`, `"less"`, `"custom"`, `"no-preference"`); anything
    /// else is refused by name, because a typo that silently meant "no preference" would measure as
    /// a correct engine that resolved the wrong query.
    pub fn set_media_preferences(
        &mut self,
        contrast: Option<&str>,
        forced_colors: Option<bool>,
        inverted_colors: Option<bool>,
    ) -> Result<(), String> {
        let contrast = match contrast {
            None => 0,
            Some("no-preference") => 0,
            Some("more") => 1,
            Some("less") => 2,
            Some("custom") => 3,
            Some(other) => return Err(format!("prefers-contrast: unknown value \"{other}\"")),
        };
        let mut preferences = blitz_dom::MediaPreferences {
            reduced_motion: self.reduced_motion,
            contrast,
            forced_colors: self.forced_colors,
            inverted_colors: self.inverted_colors,
        };
        if let Some(value) = forced_colors {
            preferences.forced_colors = value;
        }
        if let Some(value) = inverted_colors {
            preferences.inverted_colors = value;
        }
        self.forced_colors = preferences.forced_colors;
        self.inverted_colors = preferences.inverted_colors;
        self.doc.set_media_preferences(preferences);
        self.dirty = true;
        self.sync_dirty();
        Ok(())
    }

    /// Whether the pointer is a finger rather than a mouse.
    ///
    /// A touch-only device matches `(hover: none)` and `(pointer: coarse)`, so a hover rule
    /// guarded by Tailwind's `@media (hover:hover)` — the one Tailwind puts around every
    /// `hover:` class — does not apply after a tap. A pointer event from a finger also drops the
    /// hover state when it is released, so a tap never leaves a hover behind. There is one
    /// pointer for the whole UI: a host with both a mouse and a touchscreen picks which one the
    /// game is being driven by.
    pub fn set_pointer_kind(&mut self, touch: bool) {
        if touch == self.touch {
            // A host states the pointer's kind on every pointer event it delivers, so this runs per
            // mouse move. A kind that has not changed restyles nothing, and a repaint per mouse move
            // is the difference between a HUD that costs nothing when idle and one that does not.
            return;
        }
        self.touch = touch;
        self.doc.set_touch(touch);
        self.dirty = true;
        self.sync_dirty();
    }

    fn color_scheme(&self) -> ColorScheme {
        if self.dark {
            ColorScheme::Dark
        } else {
            ColorScheme::Light
        }
    }

    /// Repaint if anything changed. Returns whether a new frame was produced; the frame counter
    /// advances only when it was.
    pub fn render(&mut self) -> bool {
        self.sync_dirty();
        // A running transition is itself a reason to repaint: it moves pixels on every frame
        // until the clock passes its end, at which point `is_animating` goes false and the
        // counter stops again. An idle UI still never repaints.
        if !self.dirty && !self.sampled_backdrop && !self.doc.is_animating() {
            return false;
        }
        let (width, height, scale) = (self.width, self.height, self.scale);
        let (pw, ph) = (device_px(width, scale), device_px(height, scale));
        self.doc.resolve(self.animation_seconds());
        let mut scene = anyrender_vello_cpu::VelloCpuScenePainter::new(pw as u16, ph as u16);
        scene.backdrop_source = self.backdrop_source;
        blitz_paint::paint_scene(&mut scene, &mut self.doc, scale as f64, pw, ph, 0, 0);
        // vello_cpu's pixmap is already premultiplied RGBA8, which is what the host's existing
        // texture upload wants. Nothing to convert.
        self.sampled_backdrop = scene.sampled_backdrop();
        self.pixels = scene
            .finish()
            .data()
            .iter()
            .flat_map(|px| [px.r, px.g, px.b, px.a])
            .collect();
        self.frame = (pw, ph);
        self.dirty = false;
        self.counter += 1;
        true
    }

    /// Deliver a pointer event at normalised viewport coordinates. Returns whether the UI
    /// consumed the pointer — that is, whether the hit node or one of its ancestors has a
    /// listener, which is what tells the host not to also treat this as a game click. `kind` is
    /// `move`, `down`, `up` or `leave`.
    pub fn pointer(&mut self, kind: &str, nx: f32, ny: f32, buttons: i32) -> Result<bool, String> {
        let x = nx * self.width as f32;
        let y = ny * self.height as f32;
        if !matches!(kind, "move" | "down" | "up" | "leave") {
            return Err(format!("pointer: unsupported event \"{kind}\""));
        }
        // Hit testing reads layout, so it has to be current even when the host has not asked for
        // a frame since the last batch.
        self.doc.resolve(self.animation_seconds());
        // An open list owns the next click, including a click outside that dismisses it.
        if self.open_select.is_some() {
            if kind == "up" {
                self.select_pointer(x, y);
                return Ok(true);
            }
            if kind == "down" {
                return Ok(true);
            }
        }
        if kind == "down" && !self.selects.is_empty() {
            self.pressed_select = self
                .doc
                .element_from_point(x, y)
                .filter(|node| self.selects.contains(node));
        }
        if kind == "leave" {
            self.pressed_select = None;
        }
        let dragged = self.range_pointer(kind, x, y);
        let consumed = dragged || self.hit_test_at(x, y);
        if kind == "leave" {
            if self.doc.clear_hover() {
                self.dirty = true;
            }
            return Ok(dragged);
        }

        let data = BlitzPointerEvent {
            id: if self.touch {
                BlitzPointerId::Finger(0)
            } else {
                BlitzPointerId::Mouse
            },
            is_primary: true,
            coords: PointerCoords {
                page_x: x,
                page_y: y,
                screen_x: x,
                screen_y: y,
                client_x: x,
                client_y: y,
            },
            button: MouseEventButton::Main,
            buttons: if buttons != 0 {
                MouseEventButtons::Primary
            } else {
                MouseEventButtons::None
            },
            mods: Default::default(),
            details: PointerDetails {
                pressure: if buttons != 0 { 0.5 } else { 0.0 },
                ..Default::default()
            },
            element: Default::default(),
            active_pointers: Default::default(),
        };
        let ui_event = match kind {
            "move" => UiEvent::PointerMove(data.clone()),
            "down" => {
                // A press focuses what it lands on, as a browser does, and without the focus
                // ring: `:focus-visible` matches a control focused by keyboard, not one focused
                // by a click.
                self.focus_at(x, y, false);
                UiEvent::PointerDown(data)
            }
            _ => UiEvent::PointerUp(data),
        };

        {
            let Self {
                doc,
                callers,
                listeners,
                out,
                dropped,
                event_dispatch,
                ..
            } = self;
            let mut driver = EventDriver::new(
                doc,
                Recorder {
                    callers,
                    listeners,
                    out,
                    dropped,
                    dispatch: event_dispatch,
                },
            );
            driver.handle_ui_event(ui_event);
        }
        if kind == "up" {
            // Blitz's click default action blurs whenever nothing matched, which for a plain
            // `<button>` is every time. A browser focuses the control a click lands on and
            // leaves it focused, so the focus a press set is restored after the click.
            self.focus_at(x, y, false);
            if self
                .pressed_select
                .take()
                .is_some_and(|node| self.doc.element_from_point(x, y) == Some(node))
            {
                self.select_pointer(x, y);
            }
        }
        self.sync_dirty();
        Ok(consumed)
    }

    /// Refresh the raster in place. Canvas2D supplies unpremultiplied RGBA8.
    pub fn canvas_pixels(&mut self, id: u32, width: u32, height: u32, data: &[u8]) -> bool {
        use blitz_dom::node::{ImageData, RasterImageData, SpecialElementData};
        if !(1..=8192).contains(&width)
            || !(1..=8192).contains(&height)
            || data.len() != width as usize * height as usize * 4
        {
            return false;
        }
        let Some(node) = self.ids.get(&id).and_then(|n| self.doc.get_node_mut(*n)) else {
            return false;
        };
        if tag_name(node) != local_name!("canvas") {
            return false;
        }
        let image = RasterImageData::new(width, height, Arc::new(data.to_vec()));
        node.element_data_mut().unwrap().special_data =
            SpecialElementData::Image(Box::new(ImageData::Raster(image)));
        self.dirty = true;
        true
    }

    /// Down, move, up, cancel. A drag follows the pressed element. Button 2
    /// is a context-menu action and emits only one point.
    pub fn canvas_pointer(&mut self, kind: u32, nx: f32, ny: f32, button: u32) -> bool {
        let x = nx * self.width as f32;
        let y = ny * self.height as f32;
        if kind == 0 {
            if self.open_select.is_some() || self.dragging.is_some() {
                return false;
            }
            self.doc.resolve(self.animation_seconds());
            let Some(node) = self.doc.element_from_point(x, y) else {
                return false;
            };
            if !self
                .doc
                .get_node(node)
                .is_some_and(|n| tag_name(n) == local_name!("canvas"))
                || !self
                    .listeners
                    .get(&node)
                    .is_some_and(|s| s.contains("pointerdown"))
                || !matches!(button, 0 | 2)
            {
                return false;
            }
            self.canvas_drag = Some((node, button));
        }
        let Some((node, pressed)) = self.canvas_drag else {
            return false;
        };
        if kind >= 2 {
            if kind == 2 && pressed != button {
                return false;
            }
            self.canvas_drag = None;
            return true;
        }
        if kind == 1 && pressed == 2 {
            return true;
        }
        let Some(rect) = self.doc.get_client_bounding_rect(node) else {
            return false;
        };
        if rect.width <= 0. || rect.height <= 0. {
            return false;
        }
        let x = ((f64::from(x) - rect.x) / rect.width).clamp(0., 1.);
        let y = ((f64::from(y) - rect.y) / rect.height).clamp(0., 1.);
        let id = self.callers[&node];
        if self.out.len() == EVENT_QUEUE_CAP {
            self.out.pop_front();
            self.dropped += 1;
        }
        self.out.push_back(format!(
            r#"{{"type":"canvas","id":{id},"x":{x:?},"y":{y:?},"button":{pressed}}}"#
        ));
        true
    }

    fn select_options(&self, select: NodeId) -> Vec<NodeId> {
        self.doc
            .get_node(select)
            .unwrap()
            .children
            .iter()
            .copied()
            .filter(|id| {
                self.doc
                    .get_node(*id)
                    .is_some_and(|n| tag_name(n) == local_name!("option"))
            })
            .collect()
    }

    // A controlled select's value is the option value, not its visible label.
    // Keep the caller's options in the document, including hidden choices.
    fn sync_selects(&mut self) {
        for &select in &self.selects {
            let options = self.select_options(select);
            let value = self
                .doc
                .get_node(select)
                .unwrap()
                .attr(local_name!("value"));
            let current = options
                .iter()
                .find(|id| {
                    let option = self.doc.get_node(**id).unwrap();
                    match value {
                        Some(value) => option
                            .attr(local_name!("value"))
                            .map_or_else(|| option.text_content() == value, |v| v == value),
                        None => option.attr(local_name!("selected")).is_some(),
                    }
                })
                .or(options.first())
                .copied();
            for option in options {
                let wanted = Some(option) == current;
                if self
                    .doc
                    .get_node(option)
                    .unwrap()
                    .attr(LocalName::from("tn-current"))
                    .is_some()
                    == wanted
                {
                    continue;
                }
                if wanted {
                    self.doc
                        .mutate()
                        .set_attribute(option, qual_attr("tn-current"), "");
                } else {
                    self.doc
                        .mutate()
                        .clear_attribute(option, qual_attr("tn-current"));
                }
            }
        }
    }

    fn close_select(&mut self) {
        if let Some((_, list)) = self.open_select.take() {
            self.doc
                .mutate()
                .remove_and_drop_node_with(list, &mut |_| {});
            self.dirty = true;
        }
    }

    // The list opens above a footer or below a control near the top. A copy
    // of each label keeps the closed control's dimensions while it is open.
    fn select_pointer(&mut self, x: f32, y: f32) {
        let hit = self.doc.element_from_point(x, y);
        if let Some((select, list)) = self.open_select {
            if let Some(index) =
                self.doc
                    .get_node(list)
                    .unwrap()
                    .children
                    .iter()
                    .position(|option| {
                        self.doc
                            .get_client_bounding_rect(*option)
                            .is_some_and(|rect| {
                                let x = f64::from(x);
                                let y = f64::from(y);
                                x >= rect.x
                                    && x < rect.x + rect.width
                                    && y >= rect.y
                                    && y < rect.y + rect.height
                            })
                    })
            {
                if let Some(&option) = self.select_options(select).get(index) {
                    if is_disabled(&self.doc, option) {
                        return;
                    }
                    if self
                        .doc
                        .get_node(option)
                        .unwrap()
                        .attr(LocalName::from("tn-current"))
                        .is_none()
                    {
                        self.change_event(select, index as f64, false);
                    }
                }
            }
            self.close_select();
            return;
        }
        let Some(select) = hit else {
            return;
        };
        if !self.selects.contains(&select)
            || is_disabled(&self.doc, select)
            || !self
                .listeners
                .get(&select)
                .is_some_and(|events| events.contains("change"))
        {
            return;
        }
        let options = self.select_options(select);
        if options.is_empty() {
            return;
        }
        let above = y > self.height as f32 * 0.5;
        let mut m = self.doc.mutate();
        let list = m.create_element(qual("tn-choices"), vec![]);
        m.set_attribute(
            list,
            qual_attr("style"),
            if above { "bottom:100%" } else { "top:100%" },
        );
        for option in options {
            let label = m.doc.get_node(option).unwrap().text_content();
            let row = m.create_element(qual("option"), vec![]);
            if is_disabled(&m.doc, option) {
                m.set_attribute(row, qual_attr("disabled"), "");
            }
            let text = m.create_text_node(&label);
            m.append_children(row, &[text]);
            m.append_children(list, &[row]);
        }
        m.append_children(select, &[list]);
        self.open_select = Some((select, list));
        self.dirty = true;
    }

    fn position_range(&mut self, node: NodeId) {
        let Some(&(_, thumb)) = self.ranges.get(&node) else {
            return;
        };
        let Some(el) = self.doc.get_node(node) else {
            return;
        };
        let (min, max, value) = range_value(el, None);
        let percent = if max > min && (max - min).is_finite() {
            (value - min) / (max - min) * 100.0
        } else {
            0.0
        };
        let style = format!("left:{percent}%;transform:translateX(-{percent}%)");
        self.doc
            .mutate()
            .set_attribute(thumb, qual_attr("style"), &style);
    }

    // Follow the pressed slider even outside its bounds. A final, separate
    // release event lets a controlled input resume following published state.
    fn range_pointer(&mut self, kind: &str, x: f32, y: f32) -> bool {
        let node = if kind == "down" {
            let Some(node) = self.doc.element_from_point(x, y) else {
                return false;
            };
            if !self
                .listeners
                .get(&node)
                .is_some_and(|s| s.contains("change"))
                || is_disabled(&self.doc, node)
            {
                return false;
            }
            node
        } else if let Some((node, _)) = self.dragging {
            node
        } else {
            return false;
        };
        let Some(&(track, thumb)) = self.ranges.get(&node) else {
            return false;
        };
        let Some(track) = self.doc.get_client_bounding_rect(track) else {
            return false;
        };
        let Some(thumb) = self.doc.get_client_bounding_rect(thumb) else {
            return false;
        };
        let Some(el) = self.doc.get_node(node) else {
            return false;
        };
        let span = track.width - thumb.width;
        let ratio = if span > 0.0 {
            ((f64::from(x) - track.x - thumb.width * 0.5) / span).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let (_, _, mut value) = range_value(el, Some(ratio));
        if kind == "leave" {
            value = self.dragging.unwrap().1;
        }
        let dragging = matches!(kind, "down" | "move");
        if kind == "move" && self.dragging == Some((node, value)) {
            return true;
        }
        self.dragging = dragging.then_some((node, value));
        self.change_event(node, value, dragging);
        true
    }

    fn change_event(&mut self, node: NodeId, value: f64, dragging: bool) {
        let id = self.callers[&node];
        if self.out.len() == EVENT_QUEUE_CAP {
            self.out.pop_front();
            self.dropped += 1;
        }
        self.out.push_back(format!(
            r#"{{"type":"change","id":{id},"value":{value:?},"dragging":{dragging}}}"#
        ));
    }

    /// Focus the element under the pointer, with or without the focus ring, if it is one a Tab
    /// would stop at. A disabled control is not focusable, so a click on it does not move focus
    /// either.
    fn focus_at(&mut self, x: f32, y: f32, focus_visible: bool) {
        if let Some(node) = self.doc.element_from_point(x, y) {
            if is_focusable(&self.doc, node) {
                self.doc.set_focus_visible(node, focus_visible);
            }
        }
    }

    /// Deliver a key press or release, and report whether the UI consumed it — that is, whether
    /// the game must not also act on it. `key` is a `KeyboardEvent.key` value; only `Tab`,
    /// `Enter`, the space key (`" "`) and `Escape` are modelled, and every other key is left to
    /// the game.
    ///
    /// A key is consumed only while the UI can use it, so a game with no focusable UI loses
    /// nothing and a focused control never doubles as a game control:
    ///
    /// - `Tab`/`Shift+Tab` while there is at least one tab stop, or focus is already inside the
    ///   document. A document with nothing to focus consumes no Tab at all.
    /// - `Enter` and the space key, on the press and the release, while something that would
    ///   activate holds focus. Activation is the browser's own split — `Enter` fires the click on
    ///   the press, the space key on the release — so a held key does not repeat its click, and
    ///   the other half is consumed too so a game acting on key-up does not handle one activation
    ///   a second time.
    /// - `Escape` while the UI holds focus, which it then drops. A browser returns focus to the
    ///   document from a control that took it.
    ///
    /// `Tab` and `Shift+Tab` move focus through the focusable elements in document order: a
    /// non-disabled `<button>`, anything with `tabindex` `>= 0`, an `<a href>`, a text input.
    /// Like a browser, running off either end takes focus out of the document (which is
    /// [`None`] from [`CssUi::focused_id`]) and the next Tab re-enters at the far end, rather
    /// than wrapping silently.
    pub fn key(&mut self, key: &str, down: bool, shift: bool) -> bool {
        if down && key == "Escape" && self.open_select.is_some() {
            self.close_select();
            return true;
        }
        match key {
            "Tab" => {
                if down {
                    self.tab(shift)
                } else {
                    // A Tab release moves nothing, so it belongs to the game even when the press
                    // was the UI's.
                    false
                }
            }
            "Enter" => self.activate_key(down, true),
            " " => self.activate_key(down, false),
            "Escape" => down && self.blur(),
            _ => false,
        }
    }

    /// The two activation keys, which differ only in which half fires the click. Nothing is
    /// consumed unless the focus is on something that would activate, so `Enter` on a page with no
    /// buttons is the game's key.
    fn activate_key(&mut self, down: bool, fires_on_press: bool) -> bool {
        if !self.will_activate() {
            return false;
        }
        if down == fires_on_press {
            self.activate();
        }
        true
    }

    /// The browser's focus fixup: a focused element that is no longer rendered (removed, or
    /// `display:none` on it or an ancestor) loses focus, so its keys go back to the game. Styles
    /// are resolved only while something holds focus, which a HUD rarely does.
    fn fixup_focus(&mut self) {
        if self.focused_id().is_none() {
            return;
        }
        self.doc.resolve(self.animation_seconds());
        if let Some(node) = self.doc.get_focussed_node_id() {
            if !is_rendered(&self.doc, node) {
                self.doc.clear_focus();
                self.dirty = true;
            }
        }
    }

    /// Take focus out of the document. Returns whether there was any to take.
    fn blur(&mut self) -> bool {
        if self.focused_id().is_none() {
            return false;
        }
        self.doc.clear_focus();
        self.dirty = true;
        self.sync_dirty();
        true
    }

    /// The id of the focused element, or [`None`] when nothing in the document has focus.
    ///
    /// The body counts as nothing: blitz parks focus there when no element has taken it, and a
    /// caller asking this wants to know whether a control has the keyboard, not which node is
    /// standing in for one.
    pub fn focused_id(&self) -> Option<u32> {
        let node = self.doc.get_focussed_node_id()?;
        let id = *self.callers.get(&node)?;
        if id == BODY_ID {
            None
        } else {
            Some(id)
        }
    }

    /// Move focus to a caller's element by id, the way a host does when a dialog opens, a form's
    /// first field is activated from code, or a test wants a control focused without a pointer.
    ///
    /// Returns whether the id named a focusable element: a `<div>` with no `tabindex` is not one, so
    /// a host that asks for it learns that nothing moved rather than believing the address worked.
    /// The ring is not shown — this is a programmatic focus, and a browser paints `:focus` without
    /// `:focus-visible` for one.
    pub fn focus(&mut self, id: u32) -> bool {
        let Some(node) = self.ids.get(&id).copied() else {
            return false;
        };
        // A node created in this batch has no style yet, and only a style says it is rendered.
        self.doc.resolve(self.animation_seconds());
        if !is_focusable(&self.doc, node) {
            return false;
        }
        self.doc.set_focus_visible(node, false);
        // Focusing restyles the node, and the document's redraw flag is not what makes that paint:
        // a host that only asks for the next frame would get the previous one.
        self.dirty = true;
        self.sync_dirty();
        true
    }

    /// Move focus one element forwards (`shift` for backwards), or out of the document when
    /// there is nowhere left to go. Returns whether the document had a use for the key: nothing
    /// to focus and no focus to move is a game that owns its own Tab, not a UI that swallowed one.
    fn tab(&mut self, shift: bool) -> bool {
        self.doc.resolve(self.animation_seconds());
        let stops = self.tab_stops();
        let current = self.doc.get_focussed_node_id();
        if stops.is_empty() && self.focused_id().is_none() {
            return false;
        }
        let next = match current.and_then(|node| stops.iter().position(|stop| *stop == node)) {
            // Focus is on a stop: the next one in document order, or none — a browser does not
            // wrap from the last stop to the first, it moves focus out of the document.
            Some(at) => {
                if shift {
                    stops[..at].last().copied()
                } else {
                    stops.get(at + 1).copied()
                }
            }
            // Focus is outside the document (the body, or nowhere): a Tab re-enters at the far
            // end.
            None => {
                if shift {
                    stops.last().copied()
                } else {
                    stops.first().copied()
                }
            }
        };
        match next {
            Some(node) => {
                self.doc.set_focus_visible(node, true);
            }
            None => {
                self.doc.clear_focus();
            }
        }
        self.dirty = true;
        self.sync_dirty();
        true
    }

    /// Every element a Tab stops at, in document order: blitz's own focusability, which is a
    /// non-disabled `<button>`, `<a href>` or text input, or anything with `tabindex` `>= 0`.
    fn tab_stops(&self) -> Vec<NodeId> {
        let mut stops = Vec::new();
        let mut stack = vec![self.doc.root_node().id];
        while let Some(node_id) = stack.pop() {
            let Some(node) = self.doc.get_node(node_id) else {
                continue;
            };
            // A `display:none` subtree is not in the sequential focus order.
            if node.is_element() && !is_displayed(node) {
                continue;
            }
            if node.is_focussable() {
                stops.push(node_id);
            }
            // Pushed in reverse, so the first child is walked first: document order is what Tab
            // follows, and it is also what `next_node` cannot be used for here because that
            // wraps round to the start instead of running out.
            stack.extend(node.children.iter().rev().copied());
        }
        stops
    }

    /// Whether activation would fire a click here: a non-disabled `<button>` is the only
    /// thing in this document that Enter or the space key activates, so this is what decides
    /// whether either key is the UI's.
    fn will_activate(&self) -> bool {
        self.doc
            .get_focussed_node_id()
            .is_some_and(|node| self.is_activatable(node))
    }

    fn is_activatable(&self, node: NodeId) -> bool {
        let is_button = self
            .doc
            .get_node(node)
            .is_some_and(|n| tag_name(n) == local_name!("button"));
        is_button && !is_disabled(&self.doc, node)
    }

    /// Fire one `click` on the focused element if a browser would: Enter and the space key
    /// activate a button, and nothing else here.
    fn activate(&mut self) -> bool {
        let Some(node) = self.doc.get_focussed_node_id() else {
            return false;
        };
        if !self.is_activatable(node) {
            return false;
        }
        // The click goes to the same listeners a pointer click would, and stops there: the
        // button's own default action (`handle_click`) is form submission and focus bookkeeping,
        // neither of which this document has, and running it would clear the focus that
        // activation is supposed to leave alone.
        let chain = self.doc.node_chain(node);
        let mut event = DomEvent::new(node, DomEventData::Click(self.synthetic_pointer()));
        let mut state = EventState::default();
        Recorder {
            callers: &self.callers,
            listeners: &self.listeners,
            out: &mut self.out,
            dropped: &mut self.dropped,
            dispatch: &mut self.event_dispatch,
        }
        .handle_event(&chain, &mut event, &mut self.doc, &mut state);
        self.dirty = true;
        self.sync_dirty();
        true
    }

    /// A pointer event at the focus ring's own position, which is what a `click` DOM event
    /// carries: the coords are only read by handlers for pointer compatibility.
    fn synthetic_pointer(&self) -> BlitzPointerEvent {
        BlitzPointerEvent {
            id: BlitzPointerId::Mouse,
            is_primary: true,
            coords: PointerCoords {
                page_x: 0.0,
                page_y: 0.0,
                screen_x: 0.0,
                screen_y: 0.0,
                client_x: 0.0,
                client_y: 0.0,
            },
            button: MouseEventButton::Main,
            buttons: MouseEventButtons::None,
            mods: Default::default(),
            details: PointerDetails {
                pressure: 0.0,
                ..Default::default()
            },
            element: Default::default(),
            active_pointers: Default::default(),
        }
    }

    /// Scroll at `nx`/`ny` by `dx`/`dy` CSS pixels, and report whether anything moved.
    ///
    /// The nearest ancestor of the element under the pointer which can move in that direction
    /// takes the whole delta, and the scroll stops there: a wheel tick is latched to one
    /// scroller, so a list that took part of the delta does not hand the rest to the page. A
    /// scroller that cannot move at all passes the event to the next one.
    pub fn wheel(&mut self, nx: f32, ny: f32, dx: f32, dy: f32) -> bool {
        if dx == 0.0 && dy == 0.0 {
            return false;
        }
        self.doc.resolve(self.animation_seconds());
        let hit = self
            .doc
            .element_from_point(nx * self.width as f32, ny * self.height as f32);
        let moved = self
            .doc
            .scroll_wheel(hit, dx as f64, dy as f64, &mut |_| {});
        if moved {
            self.dirty = true;
            self.sync_dirty();
        }
        moved
    }

    /// Scroll every scrollable ancestor of `id` so the element is visible, honouring its
    /// `scroll-margin` and each ancestor's `scroll-padding` — `scrollIntoView({ block: "start",
    /// inline: "start" })`. Returns whether anything scrolled.
    pub fn scroll_into_view(&mut self, id: u32, block_end: bool, inline_end: bool) -> bool {
        let Some(node) = self.ids.get(&id).copied() else {
            return false;
        };
        self.doc.resolve(self.animation_seconds());
        let moved = self.doc.scroll_node_into_view(node, block_end, inline_end);
        if moved {
            self.dirty = true;
            self.sync_dirty();
        }
        moved
    }

    /// `[scrollLeft, scrollTop]` of an element, in CSS pixels.
    pub fn scroll_offset(&mut self, id: u32) -> Option<[f64; 2]> {
        let node = *self.ids.get(&id)?;
        let node = self.doc.get_node(node)?;
        if !node.is_element() {
            return None;
        }
        let offset = *node.scroll_offset();
        Some([offset.x, offset.y])
    }

    /// The ids of every element that has moved off its origin, ascending.
    ///
    /// A document holds thousands of elements and a handful of scrollers, so a host that wants to
    /// report where the UI has scrolled to asks for the moved ones rather than sweeping every id.
    pub fn scrolled_ids(&self) -> Vec<u32> {
        let mut ids: Vec<u32> = self
            .ids
            .iter()
            .filter(|(_, node)| {
                self.doc.get_node(**node).is_some_and(|node| {
                    node.is_element() && {
                        let offset = *node.scroll_offset();
                        offset.x != 0.0 || offset.y != 0.0
                    }
                })
            })
            .map(|(&id, _)| id)
            .collect();
        ids.sort_unstable();
        ids
    }

    /// Whether the UI consumes the pointer at `nx`/`ny`. The same predicate [`CssUi::pointer`]
    /// returns, without delivering an event.
    pub fn hit_test(&mut self, nx: f32, ny: f32) -> bool {
        self.doc.resolve(self.animation_seconds());
        self.hit_test_at(nx * self.width as f32, ny * self.height as f32)
    }

    /// The box of a node the host created, in CSS pixels: `[x, y, width, height]`. An inline node
    /// reports the line box its text laid out to, so this is where a font's own advances are read
    /// back. Layout is resolved first, so it answers even before the first `render`.
    pub fn node_box(&mut self, id: u32) -> Option<[f64; 4]> {
        self.doc.resolve(self.animation_seconds());
        let node = *self.ids.get(&id)?;
        // A text node has no layout of its own to ask: blitz panics rather than answering.
        if !self.doc.get_node(node)?.is_element() {
            return None;
        }
        let rect = self.doc.get_client_bounding_rect(node)?;
        Some([rect.x, rect.y, rect.width, rect.height])
    }

    fn hit_test_at(&self, x: f32, y: f32) -> bool {
        if self.open_select.is_some() {
            return true;
        }
        let Some(mut node) = self.doc.element_from_point(x, y) else {
            return false;
        };
        // A disabled control is not a hit target: it emits nothing, and it does not claim the
        // pointer from the game behind it.
        if is_disabled(&self.doc, node) {
            return false;
        }
        loop {
            if self
                .listeners
                .get(&node)
                .is_some_and(|events| !events.is_empty())
            {
                return true;
            }
            match self.doc.get_node(node).and_then(|n| n.parent) {
                Some(parent) => node = parent,
                None => return false,
            }
        }
    }

    /// Take the outbound events queued since the last call, one JSON object per line. Empty
    /// means the host does not need to run the UI's event drain this frame.
    pub fn take_events(&mut self) -> Vec<String> {
        self.out.drain(..).collect()
    }

    /// How many events were dropped because the queue was full.
    pub fn dropped_events(&self) -> u64 {
        self.dropped
    }

    /// The latest frame: premultiplied RGBA8, `frame_width()` bytes per row.
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }

    pub fn frame_width(&self) -> u32 {
        self.frame.0
    }

    pub fn frame_height(&self) -> u32 {
        self.frame.1
    }

    /// Frames produced so far. Advances only when `render` produced one.
    pub fn counter(&self) -> u64 {
        self.counter
    }

    /// `(css width, css height, device scale)`.
    pub fn viewport(&self) -> (u32, u32, f32) {
        (self.width, self.height, self.scale)
    }

    fn bind(&mut self, id: u32, node: NodeId) {
        self.ids.insert(id, node);
        self.callers.insert(node, id);
    }

    /// A read-only copy of the current tree, so a batch can be checked against the ids it is
    /// about to change (including the ones it creates itself) without touching the document.
    fn shadow(&self) -> Shadow {
        let mut tree = Shadow {
            live: self.ids.keys().copied().collect(),
            vector: HashMap::new(),
            paint_attrs: HashMap::new(),
            filter_attrs: HashMap::new(),
            text: HashSet::new(),
            parent: HashMap::new(),
            children: HashMap::new(),
        };
        let mut stack: Vec<(u32, NodeId)> =
            self.ids.iter().map(|(&id, &node)| (id, node)).collect();
        while let Some((parent_id, node)) = stack.pop() {
            let Some(dom) = self.doc.get_node(node) else {
                continue;
            };
            if let Some(el) = dom.element_data() {
                tree.record_vector(parent_id, el.name.local.as_ref());
                let paint = match tree.vector.get(&parent_id) {
                    Some(&"g") => el.attr(LocalName::from("clip-path")),
                    Some(&"clipPath" | &"linearGradient") => el.attr(local_name!("id")),
                    _ => el
                        .attr(local_name!("fill"))
                        .filter(|v| v.starts_with("url(#")),
                };
                if let Some(value) = paint {
                    tree.paint_attrs.insert(parent_id, value.to_owned());
                }
                let attr = match tree.vector.get(&parent_id) {
                    Some(&"g") => el.attr(LocalName::from("filter")),
                    Some(&"filter") => el.attr(local_name!("id")),
                    _ => None,
                };
                if let Some(value) = attr {
                    tree.filter_attrs.insert(parent_id, value.to_owned());
                }
            } else if dom.text_data().is_some() {
                tree.text.insert(parent_id);
            }
            for child in dom.children.iter() {
                if let Some(&child_id) = self.callers.get(child) {
                    tree.attach(parent_id, child_id);
                    stack.push((child_id, *child));
                }
            }
        }
        tree
    }

    /// Blitz's own "something changed" seam, folded into our one dirty flag.
    fn sync_dirty(&mut self) {
        if self.redraw.requested.swap(false, Ordering::Relaxed) {
            self.dirty = true;
        }
    }
}

/// The parent/child shape of a batch, kept alongside the live ids so validation can answer
/// "is `before` a child of `parent`" and "what does this `remove` free" without a document.
#[derive(Default)]
struct Shadow {
    live: HashSet<u32>,
    vector: HashMap<u32, &'static str>,
    paint_attrs: HashMap<u32, String>,
    filter_attrs: HashMap<u32, String>,
    text: HashSet<u32>,
    parent: HashMap<u32, u32>,
    children: HashMap<u32, Vec<u32>>,
}

impl Shadow {
    fn record_vector(&mut self, id: u32, tag: &str) {
        if let Some(&tag) = VECTOR_TAGS.iter().find(|&&candidate| candidate == tag) {
            self.vector.insert(id, tag);
        }
    }

    // Validate the final tree, not operation order. The painter can isolate one root
    // group with one local blur. Reject any use that would blur unrelated siblings.
    fn validate_filters(&self) -> Result<(), String> {
        for (group, reference) in &self.filter_attrs {
            if self.vector[group] != "g" {
                continue;
            }
            let Some(svg) = self.parent.get(group) else {
                continue;
            };
            let children = &self.children[svg];
            if self.vector.get(svg) != Some(&"svg")
                || children
                    .iter()
                    .any(|id| id != group && !matches!(self.vector[id], "defs" | "title"))
            {
                return Err("inline svg: filter requires one root group".into());
            }
            let fragment = reference
                .strip_prefix("url(#")
                .and_then(|r| r.strip_suffix(')'))
                .ok_or("inline svg: invalid local filter")?;
            let mut targets = children
                .iter()
                .filter(|id| self.vector[id] == "defs")
                .flat_map(|id| self.children.get(id).into_iter().flatten())
                .filter(|id| {
                    self.filter_attrs
                        .get(id)
                        .is_some_and(|name| name == fragment)
                });
            let Some(target) = targets.next() else {
                return Err("inline svg: missing local filter".into());
            };
            if targets.next().is_some() || self.children.get(target).map(Vec::len) != Some(1) {
                return Err("inline svg: expected one local Gaussian blur".into());
            }
        }
        Ok(())
    }

    fn validate_local_paint(&self) -> Result<(), String> {
        for (group, reference) in &self.paint_attrs {
            if matches!(self.vector[group], "clipPath" | "linearGradient") {
                continue;
            }
            let target = if self.vector[group] == "g" {
                "clipPath"
            } else {
                "linearGradient"
            };
            let Some(svg) = self.parent.get(group) else {
                continue;
            };
            let fragment = reference
                .strip_prefix("url(#")
                .and_then(|r| r.strip_suffix(')'))
                .ok_or("inline svg: invalid local clip")?;
            let mut definitions = self.children[svg]
                .iter()
                .filter(|id| self.vector[id] == "defs")
                .flat_map(|id| self.children.get(id).into_iter().flatten())
                .filter(|id| self.vector[id] == target)
                .filter(|id| {
                    self.paint_attrs
                        .get(id)
                        .is_some_and(|name| name == fragment)
                });
            if self.vector.get(svg) != Some(&"svg")
                || definitions.next().is_none()
                || definitions.next().is_some()
            {
                return Err("inline svg: expected one local paint definition".into());
            }
        }
        Ok(())
    }

    fn validate_vector_child(&self, parent: u32, child: u32) -> Result<(), String> {
        if self.text.contains(&parent) {
            return Err("inline svg: text cannot contain elements".into());
        }
        let mut ancestor = self.parent.get(&parent);
        while let Some(id) = ancestor {
            if *id == child {
                return Err("inline svg: invalid cycle".into());
            }
            ancestor = self.parent.get(id);
        }
        let legal = match self.vector.get(&parent).copied() {
            None => matches!(self.vector.get(&child).copied(), None | Some("svg")),
            Some("svg" | "g") => self.vector.get(&child).is_some_and(|tag| {
                !matches!(
                    *tag,
                    "svg" | "linearGradient" | "stop" | "clipPath" | "filter" | "feGaussianBlur"
                )
            }),
            Some("defs") => matches!(
                self.vector.get(&child).copied(),
                Some("linearGradient" | "clipPath" | "filter")
            ),
            Some("linearGradient") => self.vector.get(&child) == Some(&"stop"),
            Some("clipPath") => matches!(
                self.vector.get(&child).copied(),
                Some("path" | "circle" | "ellipse" | "line" | "polyline" | "polygon" | "rect")
            ),
            Some("filter") => self.vector.get(&child) == Some(&"feGaussianBlur"),
            Some("text" | "title") => self.text.contains(&child),
            Some(_) => false,
        };
        if !legal {
            return Err(format!("inline svg: invalid child {child} of {parent}"));
        }
        Ok(())
    }

    fn create(&mut self, id: u32) {
        self.live.insert(id);
    }

    fn attach(&mut self, parent: u32, child: u32) {
        if let Some(old) = self.parent.insert(child, parent) {
            if let Some(siblings) = self.children.get_mut(&old) {
                siblings.retain(|s| *s != child);
            }
        }
        self.children.entry(parent).or_default().push(child);
    }

    fn is_child(&self, parent: u32, child: u32) -> bool {
        self.children
            .get(&parent)
            .is_some_and(|kids| kids.contains(&child))
    }

    /// Drop `id` and everything under it.
    fn detach(&mut self, id: u32) {
        let mut stack = vec![id];
        while let Some(node) = stack.pop() {
            self.live.remove(&node);
            self.vector.remove(&node);
            self.paint_attrs.remove(&node);
            self.filter_attrs.remove(&node);
            self.text.remove(&node);
            self.parent.remove(&node);
            if let Some(kids) = self.children.remove(&node) {
                stack.extend(kids);
            }
        }
        for siblings in self.children.values_mut() {
            siblings.retain(|c| *c != id);
        }
    }
}

fn is_disabled(doc: &BaseDocument, node: NodeId) -> bool {
    doc.get_node(node)
        .is_some_and(|n| n.attr(local_name!("disabled")).is_some())
}

/// Whether a node is one `Tab` stops at: focusable in blitz's sense, which is exactly a
/// non-disabled `<button>`, `<a href>`, `<summary>` or text input, or anything with
/// `tabindex` `>= 0`.
fn is_focusable(doc: &BaseDocument, node: NodeId) -> bool {
    doc.get_node(node)
        .is_some_and(|n| n.is_focussable() && !is_disabled(doc, node))
        && is_rendered(doc, node)
}

/// Whether an element's own computed style draws it. An unstyled element counts as not drawn:
/// stylo leaves the descendants of a `display:none` element unstyled.
fn is_displayed(node: &Node) -> bool {
    node.primary_styles()
        .is_some_and(|s| !s.get_box().clone_display().is_none())
}

/// Whether a node is being rendered: attached under the document root, with no `display:none`
/// element on the way up. Styles must be resolved first.
fn is_rendered(doc: &BaseDocument, node: NodeId) -> bool {
    let root = doc.root_node().id;
    let mut at = Some(node);
    while let Some(id) = at {
        if id == root {
            return true;
        }
        let Some(n) = doc.get_node(id) else {
            return false;
        };
        if n.is_element() && !is_displayed(n) {
            return false;
        }
        at = n.parent;
    }
    false
}

/// The element's tag name, for the one place the activation rule needs it.
fn tag_name(node: &Node) -> LocalName {
    node.data
        .downcast_element()
        .map(|el| el.name.local.clone())
        .unwrap_or_default()
}

// SVG is re-parsed by usvg after layout. Keep its input to static geometry,
// paint and text. Only local filter and clip references are allowed.
fn validate_vector_attr(name: &str, value: Option<&str>) -> Result<(), String> {
    if !VECTOR_ATTRS.contains(&name)
        && !matches!(name, "id" | "class" | "style" | "role" | "title")
        && !((name.starts_with("aria-") || name.starts_with("data-"))
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
    {
        return Err(format!("attr: unsupported svg attribute {name}"));
    }
    if let Some(value) = value {
        if matches!(name, "class" | "title" | "id" | "role")
            || name.starts_with("aria-")
            || name.starts_with("data-")
        {
            return Ok(());
        }
        if matches!(name, "filter" | "clip-path") || (name == "fill" && value.starts_with("url(#"))
        {
            return match value
                .strip_prefix("url(#")
                .and_then(|v| v.strip_suffix(')'))
            {
                Some(id)
                    if !id.is_empty()
                        && id
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) =>
                {
                    Ok(())
                }
                _ => Err(format!("attr: forbidden svg {name} reference")),
            };
        }
        if name == "stdDeviation" && !value.parse::<f32>().is_ok_and(|v| v.is_finite() && v >= 0.) {
            return Err("attr: invalid svg blur".into());
        }
        let key: String = value
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .to_ascii_lowercase();
        if key.contains("url(")
            || key.contains("javascript:")
            || key.contains("data:")
            || key.contains("//")
            || key.contains("/*")
            || key.contains(['\\', '@', '<', '>'])
        {
            return Err(format!("attr: forbidden svg reference in {name}"));
        }
    }
    Ok(())
}

fn is_allowed_attr(name: &str) -> bool {
    ATTRS.contains(&name) || name.starts_with("data-") || name.starts_with("aria-")
}

fn device_px(css_px: u32, scale: f32) -> u32 {
    (css_px as f32 * scale).round() as u32
}

fn check_frame_size(width: u32, height: u32, scale: f32) -> Result<(), String> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err(format!("viewport: scale {scale} is not positive"));
    }
    let w = device_px(width, scale) as f64;
    let h = device_px(height, scale) as f64;
    if w < 1.0 || h < 1.0 {
        return Err(format!(
            "viewport: {width}x{height} at scale {scale} is empty"
        ));
    }
    if w > MAX_DIMENSION as f64 || h > MAX_DIMENSION as f64 {
        return Err(format!(
            "viewport: {width}x{height} at scale {scale} exceeds {MAX_DIMENSION}px"
        ));
    }
    Ok(())
}

/// The root-box sheet `position: fixed` needs, in CSS pixels of the current viewport.
fn root_box_css(width: u32, height: u32) -> String {
    format!(
        "html, body {{ width: {width}px; height: {height}px; margin: 0; overflow: hidden; background: transparent; }}"
    )
}

/// Chromium's user-agent defaults for the tags [`TAGS`] allows, where they differ from the
/// Gecko-derived sheet blitz-dom ships. Kept to the differences the browser oracle measures:
/// `h1`-`h6`, `p`, `ul`/`ol`/`li`, `label`, `a` and the inline emphasis tags already agree between
/// the two sheets, which the `ua-defaults` fixture is what proves.
///
/// Chromium sizes form controls with the border box, draws their border 2px outset, and sets
/// them in the platform control font (`font: 400 13.3333px Arial`, whose `line-height: normal`
/// is what makes its buttons 21px tall); Gecko's sheet leaves all three at their defaults, and
/// its 1px border is 2px of the button's height. Which face "Arial" resolves to is not a
/// user-agent question: fontconfig substitutes it to Liberation Sans, and fontique now resolves
/// the same substitution (see `vendor/PATCHES.md`), so both sides measure one face.
const UA_CSS: &str = "button { box-sizing: border-box; border-width: 2px; border-style: outset; \
     font: 400 13.3333px Arial; }
     :where([data-tn-interactive]){pointer-events:auto}
     dialog:not([open]){display:none}
     select{display:inline-block;position:relative;white-space:nowrap}
     select > option{display:none;pointer-events:none}
     select > option[tn-current]{display:block}
     tn-choices{display:block;position:absolute;z-index:1000;right:0;min-width:100%;width:max-content;background:Canvas;color:inherit;pointer-events:auto}
     tn-choices > option{display:block;height:24px;line-height:24px;padding-inline:6px;pointer-events:auto}
     tn-choices > option:hover{background:Highlight;color:HighlightText}
     tn-choices > option[disabled]{opacity:0.5}
     input[type=range]{display:inline-flex;align-items:center;box-sizing:border-box;width:129px;height:16px;padding:0;border:0}
     tn-range-track{display:block;position:relative;width:100%;height:4px;background:#bbb;pointer-events:none}
     tn-range-thumb{display:block;position:absolute;top:0;margin-top:-5px;width:14px;height:14px;border-radius:50%;background:currentColor;pointer-events:none}";

fn range_value(el: &Node, ratio: Option<f64>) -> (f64, f64, f64) {
    let number = |name: &str| {
        el.attr(LocalName::from(name))
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| v.is_finite())
    };
    let min = number("min").unwrap_or(0.0);
    let max = number("max").unwrap_or(100.0).max(min);
    let mut value = if let Some(t) = ratio {
        min * (1.0 - t) + max * t
    } else {
        number("value").unwrap_or(min * 0.5 + max * 0.5)
    }
    .clamp(min, max);
    if el.attr(LocalName::from("step")) != Some("any") {
        let step = number("step").filter(|s| *s > 0.0).unwrap_or(1.0);
        let count = ((max - min) / step + 1e-10).floor();
        if count.is_finite() {
            value = min + ((value - min) / step).round().min(count) * step;
        }
    }
    (min, max, value.clamp(min, max))
}

fn qual(tag: &str) -> QualName {
    QualName::new(
        None,
        if VECTOR_TAGS.contains(&tag) {
            ns!(svg)
        } else {
            ns!(html)
        },
        LocalName::from(tag),
    )
}

/// Attributes are un-namespaced, unlike the elements they sit on.
fn qual_attr(name: &str) -> QualName {
    QualName::new(None, ns!(), LocalName::from(name))
}

fn event_name(name: &str) -> Option<&'static str> {
    EVENTS.iter().copied().find(|e| *e == name)
}

/// Collects the DOM events a caller registered interest in. Blitz hands us the bubble chain
/// (target first, then ancestors), so "the hit node or an ancestor" is exactly this walk.
struct Recorder<'a> {
    callers: &'a HashMap<NodeId, u32>,
    listeners: &'a HashMap<NodeId, HashSet<&'static str>>,
    out: &'a mut VecDeque<String>,
    dropped: &'a mut u64,
    dispatch: &'a mut u64,
}

impl EventHandler for Recorder<'_> {
    fn handle_event(
        &mut self,
        chain: &[NodeId],
        event: &mut DomEvent,
        doc: &mut dyn Document,
        _state: &mut EventState,
    ) {
        let name = event.name();
        let mut ids = Vec::new();
        for node in chain {
            let Some(events) = self.listeners.get(node) else {
                continue;
            };
            if !events.contains(name) || is_disabled(&doc.inner(), *node) {
                continue;
            }
            let Some(id) = self.callers.get(node) else {
                continue;
            };
            ids.push(*id);
        }
        // Preserve each listener's existing message and order, but keep a multi-handler DOM
        // dispatch identifiable across the async bridge so React can stop its ancestors.
        let grouped = ids.len() > 1;
        if grouped {
            *self.dispatch = self.dispatch.wrapping_add(1);
        }
        for id in ids {
            if self.out.len() == EVENT_QUEUE_CAP {
                self.out.pop_front();
                *self.dropped += 1;
            }
            let message = if grouped {
                format!(
                    r#"{{"type":"{name}","id":{id},"dispatch":"{}"}}"#,
                    self.dispatch
                )
            } else {
                format!(r#"{{"type":"{name}","id":{id}}}"#)
            };
            self.out.push_back(message);
        }
    }
}

#[cfg(test)]
mod tests;
