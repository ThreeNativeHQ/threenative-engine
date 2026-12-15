//! `:has()`: relative-selector matching, and the restyle when the matched state changes.

use threenative_css_ui::CssUi;

fn quoted(value: &str) -> String {
    serde_json::to_string(value).expect("a &str is always JSON-encodable")
}

fn create(id: u32, tag: &str) -> String {
    format!(r#"{{"op":"create","id":{id},"tag":"{tag}"}}"#)
}

fn attr(id: u32, name: &str, value: &str) -> String {
    let value = quoted(value);
    format!(r#"{{"op":"attr","id":{id},"name":"{name}","value":{value}}}"#)
}

fn append(parent: u32, child: u32) -> String {
    format!(r#"{{"op":"append","parent":{parent},"child":{child}}}"#)
}

fn sheet(key: &str, css: &str) -> String {
    let css = quoted(css);
    format!(r#"{{"op":"sheet","key":"{key}","css":{css}}}"#)
}

fn post(ui: &mut CssUi, ops: &[String]) {
    ui.post(&format!(r#"{{"ops":[{}]}}"#, ops.join(",")))
        .expect("batch");
    assert!(ui.render(), "paint");
}

/// Un-premultiplied sRGB at one CSS pixel, or `None` where the UI left it transparent.
fn rgba(ui: &CssUi, x: u32, y: u32) -> Option<[u8; 3]> {
    let i = ((y * ui.frame_width() + x) * 4) as usize;
    let [r, g, b, a] = ui.pixels()[i..i + 4].try_into().expect("four bytes");
    if a == 0 {
        return None;
    }
    let un = |v: u8| (((v as u32 * 255) + a as u32 / 2) / a as u32).min(255) as u8;
    Some([un(r), un(g), un(b)])
}

fn ui(ops: &[String]) -> CssUi {
    let mut ui = CssUi::new(240, 160, 1.0).expect("document");
    post(&mut ui, ops);
    ui
}

#[test]
fn a_hidden_parent_shows_while_its_loading_child_is_visible() {
    let mut ui = ui(&[
        sheet(
            "s",
            "#briefing{width:120px;height:60px;background:#0f0}\n\
             #briefing.hidden{display:none}\n\
             #briefing.hidden:has(#loading:not(.hidden)){display:block !important}\n\
             #loading{width:20px;height:20px;background:#f00}",
        ),
        create(1, "div"),
        attr(1, "id", "briefing"),
        attr(1, "class", "hidden"),
        append(0, 1),
        create(2, "div"),
        attr(2, "id", "loading"),
        append(1, 2),
    ]);
    assert_eq!(
        rgba(&ui, 40, 10),
        Some([0, 255, 0]),
        ":has() keeps the briefing painted while loading is visible"
    );

    post(&mut ui, &[attr(2, "class", "hidden")]);
    assert_eq!(
        rgba(&ui, 40, 10),
        None,
        "hiding the loading child restyles the :has() parent to display:none"
    );

    post(&mut ui, &[attr(2, "class", "")]);
    assert_eq!(
        rgba(&ui, 40, 10),
        Some([0, 255, 0]),
        "showing it again brings the parent back"
    );
}

#[test]
fn relative_combinators_match_and_update_when_a_sibling_is_removed() {
    let mut ui = ui(&[
        sheet(
            "s",
            "#a{width:80px;height:40px;background:#00f}\n\
             #a:has(> #c){height:60px}\n\
             #a:has(+ #b){background:#f0f}\n\
             #b{width:80px;height:40px;background:#444}",
        ),
        create(1, "div"),
        attr(1, "id", "a"),
        append(0, 1),
        create(3, "div"),
        attr(3, "id", "c"),
        append(1, 3),
        create(2, "div"),
        attr(2, "id", "b"),
        append(0, 2),
    ]);
    assert_eq!(
        rgba(&ui, 40, 10),
        Some([255, 0, 255]),
        "the child and next-sibling conditions both match"
    );

    post(&mut ui, &[r#"{"op":"remove","id":2}"#.to_string()]);
    assert_eq!(
        rgba(&ui, 40, 10),
        Some([0, 0, 255]),
        "removing the sibling restyles the :has(+ ...) anchor"
    );
}
