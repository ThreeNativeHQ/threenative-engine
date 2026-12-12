use super::*;

/// Bytes currently held by the heap, so one test can prove that a removed subtree is released.
/// The counter is unconditional from process start, so a measurement is a delta between two
/// reads and never has to know what was allocated before it started.
pub(crate) mod heap {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering};

    pub static LIVE: AtomicUsize = AtomicUsize::new(0);

    pub struct Counting;

    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            let ptr = unsafe { System.alloc(layout) };
            if !ptr.is_null() {
                LIVE.fetch_add(layout.size(), Ordering::Relaxed);
            }
            ptr
        }
        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
            unsafe { System.dealloc(ptr, layout) }
        }
        unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new: usize) -> *mut u8 {
            let out = unsafe { System.realloc(ptr, layout, new) };
            if !out.is_null() {
                LIVE.fetch_add(new, Ordering::Relaxed);
                LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
            }
            out
        }
    }

    #[global_allocator]
    static ALLOC: Counting = Counting;
}

fn ui() -> CssUi {
    CssUi::new(480, 320, 1.0).expect("document")
}

fn make(id: u32, tag: &str) -> String {
    format!(r#"{{"op":"create","id":{id},"tag":"{tag}"}}"#)
}

#[test]
fn inline_svg_rejects_references_before_mutating() {
    let mut ui = ui();
    for (name, value) in [
        ("onload", "x"),
        ("href", "#x"),
        ("src", "x"),
        ("fill", "url(#id)"),
        ("stroke", "URL(https://example.invalid/)"),
        ("style", "fill:u/**/rl(#x)"),
        ("style", r"fill:u\72l(#x)"),
    ] {
        let ops = serde_json::json!({"ops":[{"op":"create","id":1,"tag":"svg"},
            {"op":"attr","id":1,"name":name,"value":value}]});
        assert!(
            ui.post(&ops.to_string()).unwrap_err().contains("svg"),
            "{name}"
        );
    }
    for tag in [
        "script",
        "style",
        "image",
        "foreignObject",
        "use",
        "animate",
    ] {
        assert!(ui
            .post(&format!(r#"{{"ops":[{}]}}"#, make(1, tag)))
            .is_err());
    }
    ui.post(r#"{"ops":[{"op":"create","id":1,"tag":"svg"}]}"#)
        .unwrap();
    assert!(ui
        .post(
            r#"{"ops":[{"op":"create","id":2,"tag":"img"},{"op":"append","parent":1,"child":2}]}"#
        )
        .is_err());
}

#[test]
fn inline_svg_uses_theme_colours_and_escapes_text() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
        {"op":"sheet","key":"hud","css":":root{--accent:#ff0000} .gauge{fill:none;stroke:#00ff00;stroke-width:4}"},
        {"op":"create","id":1,"tag":"svg"},
        {"op":"attr","id":1,"name":"viewBox","value":"0 0 32 32"},
        {"op":"attr","id":1,"name":"style","value":"display:block;width:32px;height:32px"},
        {"op":"create","id":2,"tag":"rect"},
        {"op":"attr","id":2,"name":"width","value":"16"},
        {"op":"attr","id":2,"name":"height","value":"16"},
        {"op":"attr","id":2,"name":"fill","value":"var(--accent)"},
        {"op":"append","parent":1,"child":2},
        {"op":"create","id":3,"tag":"polyline"},
        {"op":"attr","id":3,"name":"points","value":"16,8 22,8 32,8"},
        {"op":"attr","id":3,"name":"class","value":"gauge"},
        {"op":"append","parent":1,"child":3},
        {"op":"create","id":4,"tag":"text"},
        {"op":"text","id":5,"text":"<&</text><image/>"},
        {"op":"append","parent":4,"child":5},
        {"op":"append","parent":1,"child":4},
        {"op":"append","parent":0,"child":1}
    ]}"##).unwrap();
    assert!(ui.render());
    let markup = ui.doc.get_node(ui.ids[&1]).unwrap().outer_html();
    assert!(!markup.contains("<image"), "{markup}");
    let pixel = |x: usize| &ui.pixels()[4 * (8 * 480 + x)..4 * (8 * 480 + x) + 4];
    assert_eq!(pixel(8), [255, 0, 0, 255], "{markup}");
    assert_eq!(pixel(24), [0, 255, 0, 255], "{markup}");
}
#[test]
fn animated_hud_properties_follow_the_virtual_clock() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
      {"op":"sheet","key":"motion","css":"body{margin:0;--animate-pulse:pulse 2s cubic-bezier(.4, 0, .6, 1) infinite;--animate-hint-fade:fade 1s ease-in 10s forwards}div{width:16px;height:16px;background:red;position:absolute;top:8px}.pulse{left:160px;animation:var(--animate-pulse)}@keyframes pulse{50%{opacity:.5}}.hint{animation:var(--animate-hint-fade)}@keyframes fade{to{opacity:0}}.wave{left:40px;animation:wave 1s alternate infinite}@keyframes wave{to{height:2px}}.toast{left:80px;animation:toast 1s ease forwards}@keyframes toast{from{transform:translateY(8px)}to{transform:translateY(-4px)}}.ready{left:120px;animation:ready 2s ease-out infinite}@keyframes ready{0%{box-shadow:0 0 0 6px red}50%{box-shadow:0 0 0 6px transparent}}"},
      {"op":"create","id":1,"tag":"div"},{"op":"attr","id":1,"name":"class","value":"hint"},{"op":"append","parent":0,"child":1},
      {"op":"create","id":2,"tag":"div"},{"op":"attr","id":2,"name":"class","value":"wave"},{"op":"append","parent":0,"child":2},
      {"op":"create","id":3,"tag":"div"},{"op":"attr","id":3,"name":"class","value":"toast"},{"op":"append","parent":0,"child":3},
      {"op":"create","id":5,"tag":"div"},{"op":"attr","id":5,"name":"class","value":"pulse"},{"op":"append","parent":0,"child":5},
      {"op":"create","id":4,"tag":"div"},{"op":"attr","id":4,"name":"class","value":"ready"},{"op":"append","parent":0,"child":4}
    ]}"##).unwrap();
    for (ms, expected) in [
        (0., [255, 255, 0, 255]),
        (1000., [255, 0, 255, 0]),
        (11000., [0, 0, 255, 0]),
    ] {
        ui.set_time(ms);
        assert!(ui.render());
        let alpha = |x: usize, y: usize| ui.pixels()[4 * (480 * y + x) + 3];
        if ms == 1000. {
            assert!((127..=128).contains(&alpha(164, 16)));
        }
        assert_eq!(
            [alpha(4, 16), alpha(44, 16), alpha(84, 10), alpha(117, 16)],
            expected,
            "at {ms}ms"
        );
    }
}

#[test]
fn local_svg_gradient_resolves_in_the_owning_svg() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
      {"op":"sheet","key":"hud","css":"body{margin:0}svg{display:block;width:64px;height:64px}"},
      {"op":"create","id":1,"tag":"svg"},{"op":"attr","id":1,"name":"viewBox","value":"0 0 64 64"},
      {"op":"create","id":2,"tag":"defs"},{"op":"append","parent":1,"child":2},
      {"op":"create","id":3,"tag":"linearGradient"},{"op":"attr","id":3,"name":"id","value":"shade"},{"op":"append","parent":2,"child":3},
      {"op":"create","id":4,"tag":"stop"},{"op":"attr","id":4,"name":"stop-color","value":"red"},{"op":"append","parent":3,"child":4},
      {"op":"create","id":5,"tag":"stop"},{"op":"attr","id":5,"name":"stop-color","value":"blue"},{"op":"attr","id":5,"name":"offset","value":"1"},{"op":"append","parent":3,"child":5},
      {"op":"create","id":6,"tag":"rect"},{"op":"attr","id":6,"name":"width","value":"64"},{"op":"attr","id":6,"name":"height","value":"64"},
      {"op":"attr","id":6,"name":"fill","value":"url(#shade)"},{"op":"append","parent":1,"child":6},
      {"op":"append","parent":0,"child":1}
    ]}"##).unwrap();
    assert!(ui.render());
    let color = |x: usize, channel: usize| ui.pixels()[4 * (480 * 32 + x) + channel];
    assert!(color(4, 0) > color(4, 2));
    assert!(color(60, 0) < color(60, 2));
    assert!(ui
        .post(r##"{"ops":[{"op":"attr","id":6,"name":"fill","value":"url(#missing)"}]}"##)
        .is_err());
}

#[test]
fn local_svg_clip_restricts_paint_to_its_geometry() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
      {"op":"sheet","key":"hud","css":"body{margin:0}svg{display:block;width:64px;height:64px}"},
      {"op":"create","id":1,"tag":"svg"},{"op":"attr","id":1,"name":"viewBox","value":"0 0 64 64"},
      {"op":"create","id":2,"tag":"defs"},{"op":"append","parent":1,"child":2},
      {"op":"create","id":3,"tag":"clipPath"},{"op":"attr","id":3,"name":"id","value":"disc-1"},{"op":"append","parent":2,"child":3},
      {"op":"create","id":4,"tag":"circle"},{"op":"attr","id":4,"name":"cx","value":"32"},{"op":"attr","id":4,"name":"cy","value":"32"},
      {"op":"attr","id":4,"name":"r","value":"21"},{"op":"append","parent":3,"child":4},
      {"op":"create","id":5,"tag":"g"},{"op":"attr","id":5,"name":"clip-path","value":"url(#disc-1)"},{"op":"append","parent":1,"child":5},
      {"op":"create","id":6,"tag":"rect"},{"op":"attr","id":6,"name":"width","value":"64"},{"op":"attr","id":6,"name":"height","value":"64"},
      {"op":"attr","id":6,"name":"vector-effect","value":"non-scaling-stroke"},{"op":"append","parent":5,"child":6},
      {"op":"append","parent":0,"child":1}
    ]}"##).unwrap();
    assert!(ui.render());
    assert_eq!(ui.pixels()[4 * (480 * 32 + 32) + 3], 255);
    assert_eq!(ui.pixels()[4 * (480 * 8 + 8) + 3], 0);
    assert!(ui
        .post(r##"{"ops":[{"op":"attr","id":5,"name":"clip-path","value":"url(#unknown)"}]}"##)
        .is_err());
    assert!(ui.post(r##"{"ops":[{"op":"attr","id":5,"name":"clip-path","value":"url(https://example.org/a#disc-1)"}]}"##).is_err());
}

#[test]
fn local_svg_filter_and_mounted_autofocus() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
      {"op":"sheet","key":"hud","css":"body{margin:0}svg{display:block;width:64px;height:64px}"},
      {"op":"create","id":1,"tag":"svg"},{"op":"attr","id":1,"name":"viewBox","value":"0 0 64 64"},
      {"op":"create","id":2,"tag":"defs"},{"op":"append","parent":1,"child":2},
      {"op":"create","id":3,"tag":"filter"},{"op":"attr","id":3,"name":"id","value":"soft"},{"op":"append","parent":2,"child":3},
      {"op":"create","id":4,"tag":"feGaussianBlur"},{"op":"attr","id":4,"name":"stdDeviation","value":"2"},{"op":"append","parent":3,"child":4},
      {"op":"create","id":5,"tag":"g"},{"op":"attr","id":5,"name":"filter","value":"url(#soft)"},{"op":"append","parent":1,"child":5},
      {"op":"create","id":6,"tag":"rect"},{"op":"attr","id":6,"name":"width","value":"32"},{"op":"attr","id":6,"name":"height","value":"64"},{"op":"append","parent":5,"child":6},
      {"op":"append","parent":0,"child":1},
      {"op":"create","id":7,"tag":"button"},{"op":"attr","id":7,"name":"autofocus","value":""},{"op":"append","parent":0,"child":7}
    ]}"##).unwrap();
    assert!(ui.render());
    assert_eq!(ui.focused_id(), Some(7));
    let edge = ui.pixels()[4 * (480 * 32 + 32) + 3];
    assert!(
        (1..254).contains(&edge),
        "alpha at the blurred edge: {edge}"
    );
    // Snow's probe scales fifteen by twenty user units to an 89 by 113 CSS box.
    // The 0.22-unit sigma must scale with the viewBox before rasterization.
    ui.post(
        r##"{"ops":[
      {"op":"attr","id":1,"name":"style","value":"width:89px;height:113px"},
      {"op":"attr","id":1,"name":"viewBox","value":"0 0 15 20"},
      {"op":"attr","id":1,"name":"preserveAspectRatio","value":"none"},
      {"op":"attr","id":4,"name":"stdDeviation","value":"0.22"},
      {"op":"attr","id":6,"name":"width","value":"7.5"},
      {"op":"attr","id":6,"name":"height","value":"20"}
    ]}"##,
    )
    .unwrap();
    assert!(ui.render());
    let probe_box = ui.node_box(1);
    let alpha = |x: usize| ui.pixels()[4 * (480 * 56 + x) + 3];
    assert_eq!(probe_box, Some([0.0, 0.0, 89.0, 113.0]));
    assert_eq!(alpha(38), 255);
    assert!(
        (1..120).contains(&alpha(45)),
        "scaled blur alpha: {}",
        alpha(45)
    );
    assert_eq!(alpha(51), 0);
    // A root blur cannot include siblings, resolve another SVG, or drop a filter stage.
    for ops in [
        r##"{"ops":[{"op":"attr","id":5,"name":"filter","value":"url(#missing)"}]}"##,
        r##"{"ops":[{"op":"create","id":8,"tag":"rect"},{"op":"append","parent":1,"child":8}]}"##,
        r##"{"ops":[{"op":"create","id":8,"tag":"feGaussianBlur"},{"op":"append","parent":3,"child":8}]}"##,
    ] {
        assert!(ui.post(ops).is_err(), "unsupported SVG accepted: {ops}");
    }
    assert!(ui.post(r##"{"ops":[{"op":"attr","id":5,"name":"filter","value":"url(https://example.org/a#soft)"}]}"##).is_err());
}

#[test]
fn inline_svg_dashes_move_on_the_same_clock_as_opacity() {
    let mut ui = ui();
    ui.post(
        r##"{"ops":[
        {"op":"sheet","key":"motion","css":"body{margin:0}path{stroke-dasharray:8 8; animation:run 1s linear infinite}@keyframes run{from{stroke-dashoffset:16}to{stroke-dashoffset:0}}div{background:red;width:32px;height:16px;animation:fade 1s linear both}@keyframes fade{0%,100%{opacity:0}25%,75%{opacity:1}}"},
        {"op":"create","id":1,"tag":"svg"},
        {"op":"attr","id":1,"name":"style","value":"display:block;width:32px;height:16px"},
        {"op":"attr","id":1,"name":"viewBox","value":"0 0 32 16"},
        {"op":"create","id":4,"tag":"title"},{"op":"text","id":5,"text":"Pulse"},
        {"op":"append","parent":4,"child":5},{"op":"append","parent":1,"child":4},
        {"op":"create","id":2,"tag":"path"},
        {"op":"attr","id":2,"name":"d","value":"M0 8H32"},
        {"op":"attr","id":2,"name":"stroke","value":"#ff0000"},
        {"op":"attr","id":2,"name":"stroke-width","value":"4"},
        {"op":"append","parent":1,"child":2},
        {"op":"append","parent":0,"child":1},
        {"op":"create","id":3,"tag":"div"},
        {"op":"append","parent":0,"child":3}
    ]}"##,
    ).unwrap();
    for (ms, expected) in [
        (0., [255, 0, 0]),
        (500., [0, 255, 255]),
        (1000., [255, 0, 0]),
    ] {
        ui.set_time(ms);
        assert!(ui.render());
        let alpha = |x: usize, y: usize| ui.pixels()[4 * (480 * y + x) + 3];
        assert_eq!(
            [alpha(4, 8), alpha(12, 8), alpha(4, 24)],
            expected,
            "at {ms}ms"
        );
    }
}

#[test]
fn inline_svg_paints_and_reacts_to_attributes() {
    let mut ui = ui();
    ui.post(
        r##"{"ops":[
        {"op":"create","id":1,"tag":"svg"},
        {"op":"attr","id":1,"name":"viewBox","value":"0 0 16 16"},
        {"op":"attr","id":1,"name":"style","value":"display:block;width:32px;height:32px"},
        {"op":"create","id":2,"tag":"path"},
        {"op":"attr","id":2,"name":"d","value":"M0 0H8V16H0Z"},
        {"op":"attr","id":2,"name":"fill","value":"#ff0000"},
        {"op":"append","parent":1,"child":2},
        {"op":"append","parent":0,"child":1}
    ]}"##,
    )
    .unwrap();
    assert!(ui.render());
    let pixel =
        |ui: &CssUi, x: usize| ui.pixels()[4 * (8 * 480 + x)..4 * (8 * 480 + x) + 4].to_vec();
    assert_eq!(pixel(&ui, 8), [255, 0, 0, 255]);
    assert_eq!(pixel(&ui, 24), [0, 0, 0, 0]);
    ui.post(
        r##"{"ops":[
        {"op":"attr","id":2,"name":"d","value":"M8 0H16V16H8Z"},
        {"op":"attr","id":2,"name":"fill","value":"#00ff00"}
    ]}"##,
    )
    .unwrap();
    assert!(ui.render());
    assert_eq!(pixel(&ui, 8), [0, 0, 0, 0]);
    assert_eq!(pixel(&ui, 24), [0, 255, 0, 255]);
}

#[test]
fn frames_of_another_type_are_not_for_this_engine() {
    let mut ui = ui();
    assert!(ui.render(), "first paint");
    let painted = ui.counter();
    // The game publishes `tn:state` over the same bridge; it is ignored, never an error.
    ui.post(r#"{"type":"tn:state","state":{"frames":3}}"#)
        .expect("foreign frame is ignored");
    assert!(!ui.render(), "an ignored frame repaints nothing");
    assert_eq!(ui.counter(), painted);
    // A frame that claims to be ours but has no ops is still a malformed batch.
    let err = ui
        .post(r#"{"type":"tn:css"}"#)
        .expect_err("css frame without ops");
    assert!(err.contains("ops"), "{err}");
}

#[test]
fn rejects_unknown_op_naming_it() {
    let err = ui()
        .post(r#"{"ops":[{"op":"teleport","id":1}]}"#)
        .expect_err("unknown op");
    assert!(err.contains("teleport"), "{err}");
}

#[test]
fn layouts_for_hud_labels_and_line_breaks() {
    let mut ui = ui();
    let mut ops = Vec::new();
    for (id, tag, parent) in [
        (1, "dl", BODY_ID),
        (2, "dt", 1),
        (3, "dd", 1),
        (4, "output", 3),
        (5, "kbd", 4),
        (6, "br", 4),
        (7, "kbd", 4),
    ] {
        ops.push(make(id, tag));
        ops.push(format!(
            r#"{{"op":"append","parent":{parent},"child":{id}}}"#
        ));
    }
    for id in [2, 5, 7] {
        let child = id + 10;
        ops.push(format!(r#"{{"op":"text","id":{child},"text":"Jump"}}"#));
        ops.push(format!(
            r#"{{"op":"append","parent":{id},"child":{child}}}"#
        ));
    }
    ui.post(&format!(r#"{{"ops":[{}]}}"#, ops.join(",")))
        .unwrap();
    assert!(ui.render());
    let first = ui.node_box(5).unwrap();
    let second = ui.node_box(7).unwrap();
    assert!(
        first[2] > 0. && second[1] > first[1],
        "{first:?} {second:?}"
    );
}

#[test]
fn rejects_unknown_tag_and_leaves_document_empty() {
    let mut ui = ui();
    assert!(ui.render(), "first paint");
    let err = ui
        .post(&format!(
            r#"{{"ops":[{},{}]}}"#,
            make(1, "div"),
            make(2, "marquee")
        ))
        .expect_err("unknown tag");
    assert!(err.contains("create"), "{err}");
    assert!(err.contains("marquee"), "{err}");
    assert!(!ui.render(), "a rejected batch must not dirty the document");
    assert!(ui
        .post(&format!(r#"{{"ops":[{}]}}"#, make(1, "div")))
        .is_ok());
}

#[test]
fn rejects_unknown_id_without_applying_earlier_ops() {
    let mut ui = ui();
    assert!(ui
        .post(&format!(
            r#"{{"ops":[{},{{"op":"append","parent":0,"child":99}}]}}"#,
            make(1, "div")
        ))
        .is_err());
    // Id 1 was only created in the rejected batch, so it is still free.
    ui.post(&format!(r#"{{"ops":[{}]}}"#, make(1, "div")))
        .expect("id 1 was never really created");
}

#[test]
fn rejects_unknown_attribute_and_event() {
    let mut ui = ui();
    assert!(ui
        .post(&format!(
            r#"{{"ops":[{},{{"op":"attr","id":1,"name":"onclick","value":"x"}}]}}"#,
            make(1, "div")
        ))
        .is_err());
    assert!(ui
        .post(&format!(
            r#"{{"ops":[{},{{"op":"listen","id":1,"event":"wheel"}}]}}"#,
            make(1, "div")
        ))
        .is_err());
    ui.post(&format!(
        r#"{{"ops":[{},{{"op":"attr","id":1,"name":"data-slot","value":"a"}},{{"op":"listen","id":1,"event":"click"}}]}}"#,
        make(1, "div")
    ))
    .expect("data-* and known events are allowed");
}

#[test]
fn accepts_the_attributes_the_js_host_passes() {
    // Every one of these crosses from `@threenative/core`'s React bridge, so rejecting one
    // blanks the whole HUD rather than dropping an attribute.
    let mut ui = ui();
    ui.post(&format!(
        r#"{{"ops":[{},{}]}}"#,
        make(1, "button"),
        r#"{"op":"attr","id":1,"name":"title","value":"Inventory"}"#
    ))
    .expect("title is an attribute the host passes");
}

#[test]
fn insert_before_needs_a_real_sibling() {
    let mut ui = ui();
    let batch = format!(
        r#"{{"ops":[{},{},{},{{"op":"append","parent":0,"child":1}},{{"op":"append","parent":0,"child":2}},{{"op":"insertBefore","parent":0,"child":3,"before":2}}]}}"#,
        make(1, "div"),
        make(2, "div"),
        make(3, "span")
    );
    ui.post(&batch).expect("3 goes before 2 under the body");
    // 3 is a child of the body now, so it is a legal anchor; 2 is not a child of 1.
    assert!(ui
        .post(&format!(
            r#"{{"ops":[{},{{"op":"insertBefore","parent":1,"child":3,"before":2}}]}}"#,
            make(4, "span")
        ))
        .is_err());
}

#[test]
fn backdrop_blur_clips_a_live_scene_and_leaves_the_hud_sharp() {
    extern "C" fn world(ptr: *mut u8, len: usize) -> i32 {
        // Safety: the painter supplies its uniquely borrowed RGBA8 target.
        let pixels = unsafe { std::slice::from_raw_parts_mut(ptr, len) };
        for (i, p) in pixels.chunks_exact_mut(4).enumerate() {
            p.copy_from_slice(if i % 480 < 240 {
                &[255, 0, 0, 255]
            } else {
                &[0, 0, 255, 255]
            });
        }
        1
    }
    let mut ui = ui();
    ui.backdrop_source = Some(world);
    ui.set_sheet("glass", ":root{--blur-sm:8px}.glass{--tw-backdrop-blur:blur(var(--blur-sm));backdrop-filter:var(--tw-backdrop-blur,) var(--tw-backdrop-brightness,)}");
    ui.post(r##"{"ops":[
        {"op":"create","id":1,"tag":"div"},
        {"op":"attr","id":1,"name":"class","value":"glass"},
        {"op":"attr","id":1,"name":"style","value":"position:absolute;top:20px;left:160px;width:160px;height:60px;border-radius:20px"},
        {"op":"append","parent":0,"child":1},
        {"op":"create","id":2,"tag":"div"},
        {"op":"attr","id":2,"name":"style","value":"position:absolute;top:29px;left:235px;width:10px;height:8px;background:#00ff00"},
        {"op":"append","parent":0,"child":2}
    ]}"##).unwrap();
    assert!(ui.render());
    let pixel = |ui: &CssUi, x: usize, y: usize| {
        ui.pixels()[4 * (y * 480 + x)..4 * (y * 480 + x) + 4].to_vec()
    };
    assert_eq!(pixel(&ui, 161, 21), [0, 0, 0, 0]);
    assert_eq!(pixel(&ui, 240, 30), [0, 255, 0, 255]);
    let edge = pixel(&ui, 240, 50);
    assert!(
        edge[0] > 65 && edge[2] > 65 && edge[3] == 255,
        "edge: {edge:?}"
    );
    assert_eq!(pixel(&ui, 180, 50), [255, 0, 0, 255]);
    assert!(ui.render());
    ui.post(r#"{"ops":[{"op":"remove","id":1}]}"#).unwrap();
    assert!(ui.render());
    assert!(!ui.render());
}

#[test]
fn render_is_idempotent_until_something_changes() {
    let mut ui = ui();
    assert!(ui.render());
    let first = ui.counter();
    assert!(!ui.render());
    assert_eq!(ui.counter(), first);
    ui.set_size(481, 320).expect("resize");
    assert!(ui.render());
    assert_eq!(ui.counter(), first + 1);
}

#[test]
fn remove_frees_the_whole_subtree() {
    let mut ui = ui();
    let batch = format!(
        r#"{{"ops":[{},{},{{"op":"append","parent":0,"child":1}},{{"op":"append","parent":1,"child":2}},{{"op":"remove","id":1}}]}}"#,
        make(1, "div"),
        make(2, "span"),
    );
    ui.post(&batch).expect("batch");
    ui.post(&format!(r#"{{"ops":[{}]}}"#, make(1, "div")))
        .expect("id 1 is free again");
    // Id 2 went with its parent, so it is free too.
    ui.post(&format!(r#"{{"ops":[{}]}}"#, make(2, "span")))
        .expect("id 2 was freed with its subtree");
}

#[test]
fn mounting_and_disposing_repeatedly_releases_every_node() {
    // LIVE counts the entire process, including other tests' concurrent frame buffers.
    // Run this one check alone without changing the allocator or its leak threshold.
    if std::env::var_os("TN_CSS_HEAP_CHILD").is_none() {
        let thread = std::thread::current();
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", thread.name().unwrap()])
            .env("TN_CSS_HEAP_CHILD", "1")
            .output()
            .unwrap();
        let report = String::from_utf8_lossy(&result.stdout);
        assert!(
            result.status.success() && report.contains("1 passed"),
            "{report}"
        );
        return;
    }
    // A HUD is mounted and disposed over and over (a menu opens, a panel closes), so a removed
    // subtree must leave nothing behind. Read three ways, because a leak in any of them is the
    // same bug: the document's node tree and our two id maps by count, and the heap by bytes.
    // The heap is what caught the last one — blitz's change set kept one entry per node ever
    // created, which no count here sees.
    use tests::heap::LIVE;
    const ROWS: u32 = 50;
    const CELLS: u32 = 4;
    const CYCLES: u32 = 600;

    fn mount(ui: &mut CssUi, from: u32) {
        let mut ops = Vec::new();
        let mut id = from;
        for _ in 0..ROWS {
            let row = id;
            id += 1;
            ops.push(make(row, "div"));
            ops.push(format!(
                r#"{{"op":"append","parent":{BODY_ID},"child":{row}}}"#
            ));
            for _ in 0..CELLS {
                let cell = id;
                let text = id + 1;
                id += 2;
                ops.push(make(cell, "div"));
                ops.push(format!(r#"{{"op":"text","id":{text},"text":"x"}}"#));
                ops.push(format!(
                    r#"{{"op":"append","parent":{cell},"child":{text}}}"#
                ));
                ops.push(format!(
                    r#"{{"op":"append","parent":{row},"child":{cell}}}"#
                ));
            }
        }
        ui.post(&format!(r#"{{"ops":[{}]}}"#, ops.join(",")))
            .expect("mount");
        let removals: Vec<String> = (0..ROWS)
            .map(|r| format!(r#"{{"op":"remove","id":{}}}"#, from + r * (CELLS * 2 + 1)))
            .collect();
        ui.post(&format!(r#"{{"ops":[{}]}}"#, removals.join(",")))
            .expect("dispose");
    }
    fn counts(ui: &CssUi) -> (usize, usize, usize) {
        (ui.doc.node_count(), ui.ids.len(), ui.callers.len())
    }

    let mut ui = ui();
    mount(&mut ui, 1);
    let first = counts(&ui);
    let heap_first = LIVE.load(Ordering::Relaxed);
    for c in 1..CYCLES {
        mount(&mut ui, 1 + (c * 7) % 100_000);
        assert_eq!(counts(&ui), first, "cycle {c} changed the node counts");
    }
    let grew = LIVE.load(Ordering::Relaxed).saturating_sub(heap_first);
    // {CYCLES} x {nodes} nodes is well over a megabyte if any of them are retained, so a
    // quarter-megabyte of drift is noise (a neighbour test's own frame buffer) rather than a
    // leak; a leak of one entry per node is three times that.
    assert!(
        grew < 256 * 1024,
        "{CYCLES} mount/dispose cycles retained {grew} bytes"
    );
    // Back to the bare document the UI was constructed with: the document, html, head, body.
    assert_eq!(first.0, 4, "the document root and its three elements");
}

#[test]
fn frame_is_premultiplied_transparent_by_default() {
    let mut ui = ui();
    assert!(ui.render());
    assert_eq!(
        ui.pixels().len(),
        (ui.frame_width() * ui.frame_height() * 4) as usize
    );
    assert_eq!(&ui.pixels()[0..4], &[0, 0, 0, 0], "empty document");
}

#[test]
fn nested_colour_filters_preserve_clip_and_opacity_layers() {
    let mut ui = ui();
    ui.post(r##"{"ops":[
        {"op":"create","id":1,"tag":"div"},
        {"op":"attr","id":1,"name":"style","value":"position:absolute;inset:0;width:80px;height:80px;filter:brightness(0.5)"},
        {"op":"append","parent":0,"child":1},
        {"op":"create","id":2,"tag":"div"},
        {"op":"attr","id":2,"name":"style","value":"width:60px;height:60px;overflow:hidden;opacity:0.5"},
        {"op":"append","parent":1,"child":2},
        {"op":"create","id":3,"tag":"div"},
        {"op":"attr","id":3,"name":"style","value":"width:80px;height:80px;background:#ff0000;filter:brightness(0.5)"},
        {"op":"append","parent":2,"child":3}
    ]}"##).unwrap();
    assert!(ui.render());
    let offset = 4 * (480 * 30 + 30);
    let center = &ui.pixels()[offset..offset + 4];
    assert!(
        (28..=36).contains(&center[0]),
        "nested brightness: {center:?}"
    );
    assert!((124..=132).contains(&center[3]));
    assert_eq!(ui.pixels()[offset + 4 * 40 + 3], 0);
}

#[test]
fn marked_control_accepts_input_through_a_passive_hud() {
    let mut ui = ui();
    ui.post(
        r##"{"ops":[
        {"op":"create","id":1,"tag":"div"},
        {"op":"attr","id":1,"name":"style","value":"position:absolute;inset:0;pointer-events:none"},
        {"op":"append","parent":0,"child":1},
        {"op":"create","id":2,"tag":"button"},
        {"op":"attr","id":2,"name":"data-tn-interactive","value":"true"},
        {"op":"attr","id":2,"name":"style","value":"width:80px;height:64px"},
        {"op":"listen","id":2,"event":"click"},
        {"op":"append","parent":1,"child":2}
    ]}"##,
    )
    .unwrap();
    assert!(ui.hit_test(0.08, 0.1));
    assert!(!ui.hit_test(0.5, 0.5));
    ui.post(r##"{"ops":[{"op":"attr","id":2,"name":"style","value":"width:80px;height:64px;pointer-events:none"}]}"##).unwrap();
    assert!(!ui.hit_test(0.08, 0.1));
}

#[test]
fn flex_label_and_icon_inherit_changed_color() {
    let mut ui = ui();
    ui.set_sheet("label","button{display:flex;transition:color 100ms linear;color:red;background:none;border:0;padding:0;font-size:28px} .current{color:blue}");
    ui.post(
        r##"{"ops":[
        {"op":"create","id":1,"tag":"button"},
        {"op":"append","parent":0,"child":1},
        {"op":"create","id":2,"tag":"svg"},
        {"op":"attr","id":2,"name":"style","value":"width:24px;height:24px"},
        {"op":"attr","id":2,"name":"fill","value":"currentColor"},
        {"op":"append","parent":1,"child":2},
        {"op":"create","id":3,"tag":"circle"},
        {"op":"attr","id":3,"name":"cx","value":"12"},
        {"op":"attr","id":3,"name":"cy","value":"12"},
        {"op":"attr","id":3,"name":"r","value":"10"},
        {"op":"append","parent":2,"child":3},
        {"op":"text","id":4,"text":"Sky"},
        {"op":"append","parent":1,"child":4}
    ]}"##,
    )
    .unwrap();
    let colors = |ui: &CssUi| {
        let mut pixels = [0u8; 4];
        for (i, pixel) in ui.pixels().chunks_exact(4).enumerate() {
            let offset = if i % 480 < 24 { 0 } else { 2 };
            pixels[offset] = pixels[offset].max(pixel[0]);
            pixels[offset + 1] = pixels[offset + 1].max(pixel[2]);
        }
        pixels
    };
    assert!(ui.render());
    assert_eq!(colors(&ui), [255, 0, 255, 0]);
    ui.post(r##"{"ops":[{"op":"attr","id":1,"name":"class","value":"current"}]}"##)
        .unwrap();
    assert!(ui.render());
    for ms in [50., 150., 250.] {
        ui.set_time(ms);
        ui.render();
    }
    assert_eq!(colors(&ui), [0, 255, 0, 255]);
}
