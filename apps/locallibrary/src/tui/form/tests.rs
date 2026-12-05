use locallibrary::plugin::Cli;
use loclib_plugin::{Command, Context, Manifest};
use ratatui::crossterm::event::KeyCode;
use serde_json::json;

use super::super::app::View;
use super::super::app::testing::{LEFT, blank, key, mouse, press, spot};
use super::super::ui::screen;
use super::*;

/// A form for a command whose params are `params` (a JSON Schema; null for none).
fn form(params: Value) -> Form {
    form_in(&params, Context::default())
}

/// [`form`], where `context` says what's selected.
fn form_in(params: &Value, context: Context) -> Form {
    let mut command = json!({ "name": "c", "title": "Do it", "mode": "headless" });
    if !params.is_null() {
        command["params"] = params.clone();
    }
    let manifest = json!({
        "id": "t", "name": "T", "version": "0.1.0", "protocol": "^0.3", "contributes": { "commands": [command] },
    });
    let manifest = Manifest::parse(&manifest.to_string()).unwrap();
    let command: &'static Command = Box::leak(Box::new(manifest.contributes.commands[0].clone()));
    Form::new(Run { plugin: "t", hook: Cli::Command(command), root: None, context })
}

fn filled(f: &mut Form, texts: &[&str]) -> Result<Value, (usize, String)> {
    for (field, text) in f.fields.iter_mut().zip(texts) {
        field.text = text.to_string();
    }
    f.params()
}

/// No params, or none named, is a form of no fields: the command runs without one.
#[test]
fn a_command_without_params_has_no_form() {
    assert!(form(Value::Null).fields.is_empty());
    assert!(form(json!({ "type": "object" })).fields.is_empty());
}

/// Fields start at their defaults, a choice that can be left out at none and a switch at off.
#[test]
fn fields_start_at_their_defaults() {
    let f = form(
        json!({"type": "object", "required": ["kind"], "properties": {"n": {"type": "integer", "default": 4}, "kind": {"type": "string", "enum": ["a", "b"]}, "maybe": {"type": "string", "enum": ["a", "b"]}, "on": {"type": "boolean"}, "skip_it": {"type": "boolean", "default": true}}}),
    );
    let texts: Vec<&str> = f.fields.iter().map(|x| x.text.as_str()).collect();
    assert_eq!(texts, ["4", "a", "", "false", "true"]);
    assert_eq!(f.fields[4].label(), "skip it");
    assert_eq!(f.fields[2].choices(), ["", "a", "b"]);
    assert_eq!(f.fields[1].choices(), ["a", "b"], "a choice that's needed can't be none");
    assert!(f.fields[0].choices().is_empty());
}

/// A param from the selection (`x-from`) starts as what's selected, which it then takes: the
/// tracks, the playlist, the drive. One with nothing selected, or not from the selection (called
/// `tracks` or not), starts empty or at its default.
#[test]
fn params_from_the_selection_start_as_it() {
    let selected = Context {
        tracks: vec![3, 812],
        playlist: Some("Sets/Friday".into()),
        drive: Some("USB".into()),
        ..Context::default()
    };
    let schema = json!({ "type": "object", "properties": {
        "picked": { "type": "array", "items": { "type": "integer" }, "x-from": "selection.tracks" },
        "tracks": { "type": "array", "items": { "type": "integer" } },
        "also": { "type": "array", "items": { "type": "integer" }, "default": [1] },
        "list": { "type": "string", "x-from": "selection.playlist" },
        "on": { "type": "string", "x-from": "selection.drive" },
    } });
    let f = form_in(&schema, selected);
    let texts: Vec<&str> = f.fields.iter().map(|x| x.text.as_str()).collect();
    assert_eq!(texts, ["3, 812", "", "1", "Sets/Friday", "USB"]);
    let params = f.params().unwrap();
    assert_eq!(
        (&params["picked"], &params["list"], &params["on"]),
        (&json!([3, 812]), &json!("Sets/Friday"), &json!("USB"))
    );
    let texts: Vec<String> = form_in(&schema, Context::default()).fields.iter().map(|x| x.text.clone()).collect();
    assert_eq!(texts, ["", "", "1", "", ""]);
}

/// One from the selection that's cleared stays cleared: it's sent as null, which the host takes
/// for none rather than filling it in from the selection again. Any other left empty is left out.
#[test]
fn a_cleared_param_from_the_selection_is_none() {
    let selected = Context { playlist: Some("Sets/Friday".into()), drive: Some("USB".into()), ..Context::default() };
    let schema = json!({"type": "object", "properties": {"list": {"type": "string", "x-from": "selection.playlist"}, "on": {"type": "string", "x-from": "selection.drive"}, "note": {"type": "string"}}});
    let mut f = form_in(&schema, selected);
    let params = filled(&mut f, &["", "USB", ""]).unwrap();
    assert_eq!(params, json!({ "list": null, "on": "USB" }));
}

/// What's typed is read as the command line reads it: numbers, lists with commas between them,
/// pairs, paths made absolute (`~` for home); what's left empty is left out.
#[test]
fn what_is_typed_becomes_the_params() {
    let mut f = form(
        json!({"type": "object", "properties": {"bpm": {"type": "number"}, "ids": {"type": "array", "items": {"type": "integer"}}, "pick": {"type": "object", "additionalProperties": {"type": "integer"}}, "file": {"type": "string", "x-path": true}, "note": {"type": "string"}}}),
    );
    let home = std::env::home_dir().unwrap();
    let params = filled(&mut f, &["120.5", "1, #2,3,", "1=4, 2=5", "~/list.m3u", ""]).unwrap();
    assert_eq!(params["bpm"], json!(120.5));
    assert_eq!(params["ids"], json!([1, 2, 3]));
    assert_eq!(params["pick"], json!({ "1": 4, "2": 5 }));
    assert_eq!(params["file"], json!(home.join("list.m3u")));
    assert!(params.get("note").is_none());
    assert_eq!(filled(&mut f, &["fast"]).unwrap_err(), (0, "bpm takes a number, not \"fast\"".into()));
    assert_eq!(filled(&mut f, &["", "1", "4"]).unwrap_err(), (2, "pick takes KEY=VALUE, not \"4\"".into()));
}

/// A click on a field selects it, the wheel leaves it be, and a click outside closes the form;
/// up and shift-tab go round to the last field, and ← picks the choice before.
#[test]
fn fields_are_clicked_and_gone_round() {
    let (mut app, _dir) = blank(View::Library);
    let f = form(
        json!({"type": "object", "properties": {"first": {"type": "string"}, "second": {"type": "string", "enum": ["a", "b"]}}}),
    );
    app.modal = Some(Modal::Form(f));
    let selected = |app: &App| match &app.modal {
        Some(Modal::Form(f)) => (f.selected, f.fields[1].text.clone()),
        _ => panic!("closed"),
    };
    let second = spot(&mut app, "second");
    mouse(&mut app, ratatui::crossterm::event::MouseEventKind::ScrollDown, second);
    assert_eq!(selected(&app).0, 0);
    mouse(&mut app, LEFT, second);
    assert_eq!(selected(&app), (1, String::new()));
    app.on_key(KeyEvent::new(KeyCode::Left, ratatui::crossterm::event::KeyModifiers::NONE));
    assert_eq!(selected(&app), (1, "b".into()), "round to the last choice");
    app.on_key(KeyEvent::new(KeyCode::BackTab, ratatui::crossterm::event::KeyModifiers::SHIFT));
    app.on_key(KeyEvent::new(KeyCode::Up, ratatui::crossterm::event::KeyModifiers::NONE));
    assert_eq!(selected(&app).0, 0, "the first field is as far up as it goes");
    app.on_key(KeyEvent::new(KeyCode::Tab, ratatui::crossterm::event::KeyModifiers::NONE));
    assert_eq!(selected(&app).0, 1, "tab, the next field");
    press(&mut app, " ");
    assert_eq!(selected(&app).1, "", "space picks the next");
    mouse(&mut app, LEFT, (0, 0));
    assert!(app.modal.is_none());
}

/// What the schema refuses is said on the field it's about.
#[test]
fn the_schema_is_checked_on_the_field() {
    let mut f = form(
        json!({"type": "object", "properties": {"a": {"type": "string"}, "n": {"type": "integer", "minimum": 1}}}),
    );
    assert_eq!(filled(&mut f, &["x", "0"]).unwrap_err(), (1, "n: 0 is less than the minimum of 1".into()));
    assert_eq!(filled(&mut f, &["x", "1"]).unwrap(), json!({ "a": "x", "n": 1 }));
}

/// A whole number typed in is a param exactly when it reads as one; left empty, the form is
/// short of it only when it's needed.
#[hegel::test(test_cases = 200)]
fn prop_a_whole_number_is_taken_when_it_reads_as_one(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let required = tc.draw(gs::booleans());
    let needed: Vec<&str> = if required { vec!["n"] } else { Vec::new() };
    let mut f = form(json!({ "type": "object", "required": needed, "properties": { "n": { "type": "integer" } } }));
    let typed = tc.draw(gs::sampled_from(&["", " ", "7", " 42 ", "#9", "-3", "4.5", "x", "1e3", "99999999999"][..]));
    let read = typed.trim().strip_prefix('#').unwrap_or(typed.trim()).parse::<i64>();
    match (filled(&mut f, &[typed]), typed.trim().is_empty()) {
        (Ok(p), true) => assert!(!required && p == json!({}), "{typed:?}"),
        (Err((0, why)), true) => assert!(required && why == "n is needed", "{typed:?}: {why}"),
        (Ok(p), false) => assert_eq!(p["n"], json!(read.unwrap()), "{typed:?}"),
        (Err((0, why)), false) => assert!(read.is_err(), "{typed:?}: {why}"),
        (Err(e), _) => panic!("{e:?}"),
    }
}

/// Keys in any order keep the form whole: a field is always selected, a switch is on or off and
/// a choice is one of its choices, and what's typed goes to the field selected alone.
#[hegel::test(test_cases = 200)]
fn prop_keys_keep_the_form_whole(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = blank(View::Library);
    let f = form(
        json!({"type": "object", "properties": {"a": {"type": "string"}, "on": {"type": "boolean"}, "pick": {"type": "string", "enum": ["x", "y"]}, "b": {"type": "string"}}}),
    );
    app.modal = Some(Modal::Form(f));
    let moves = [KeyCode::Up, KeyCode::Down, KeyCode::Tab, KeyCode::BackTab, KeyCode::Left, KeyCode::Right];
    // What the two text fields should hold.
    let mut typed = [String::new(), String::new()];
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(30)) {
        let Some(Modal::Form(f)) = &app.modal else { panic!("closed") };
        let text = [0, 3].iter().position(|&i| i == f.selected);
        match tc.draw(gs::booleans()) {
            true => {
                let c = tc.draw(gs::sampled_from(&[' ', 'k', 'j', 'q', '7'][..]));
                press(&mut app, &c.to_string());
                if let Some(t) = text {
                    typed[t].push(c);
                }
            }
            false => app.on_key(KeyEvent::new(
                tc.draw(gs::sampled_from(&moves[..])),
                ratatui::crossterm::event::KeyModifiers::NONE,
            )),
        }
        let Some(Modal::Form(f)) = &app.modal else { panic!("closed") };
        assert!(f.selected < 4);
        assert!(["true", "false"].contains(&f.fields[1].text.as_str()), "{:?}", f.fields[1].text);
        assert!(["", "x", "y"].contains(&f.fields[2].text.as_str()), "{:?}", f.fields[2].text);
        assert_eq!([f.fields[0].text.as_str(), f.fields[3].text.as_str()], [typed[0].as_str(), typed[1].as_str()]);
    }
}

/// Whatever's typed into a form of lists, pairs, a path and a bounded number becomes the params
/// the command line would read from it: ids split on commas (`#` and spaces allowed), pairs as
/// `KEY=VALUE` (the last of a key winning), the path made absolute (`~` for home, quotes taken
/// off); a pair without `=` is said on its field, and a number the schema refuses on its own.
#[hegel::test(test_cases = 200)]
fn prop_what_is_typed_reads_as_the_command_line_would(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let mut f = form(
        json!({"type": "object", "properties": {"ids": {"type": "array", "items": {"type": "integer"}}, "pick": {"type": "object", "additionalProperties": {"type": "integer"}}, "file": {"type": "string", "x-path": true}, "n": {"type": "integer", "minimum": 1}}}),
    );
    let pad = |tc: &hegel::TestCase| tc.draw(gs::sampled_from(&["", " ", "  "][..]));

    let ids = tc.draw(gs::vecs(gs::integers::<u16>()).max_size(4));
    let mut typed_ids: Vec<String> = ids
        .iter()
        .map(|id| format!("{}{}{id}{}", pad(&tc), if tc.draw(gs::booleans()) { "#" } else { "" }, pad(&tc)))
        .collect();
    if !ids.is_empty() && tc.draw(gs::booleans()) {
        typed_ids.push(String::new()); // a trailing comma
    }

    let pairs =
        tc.draw(gs::vecs(gs::tuples!(gs::sampled_from(&["a", "b", "7"][..]), gs::integers::<i32>())).max_size(4));
    let mut typed_pairs: Vec<String> = pairs.iter().map(|(k, v)| format!("{}{k}={v}{}", pad(&tc), pad(&tc))).collect();
    let bad_pair = !pairs.is_empty() && tc.draw(gs::booleans());
    if bad_pair {
        typed_pairs.push("nokey".into());
    }

    let home = std::env::home_dir().unwrap();
    let here = std::env::current_dir().unwrap();
    let (file, file_is) = tc.draw(gs::sampled_from(
        &[
            ("", None),
            ("~/sets/list.m3u", Some(home.join("sets").join("list.m3u"))),
            // Rooted, so on Windows on the current drive, as the command line has it.
            ("/tmp/a set.txt", Some(std::path::absolute("/tmp/a set.txt").unwrap())),
            ("'/tmp/quoted name'", Some(std::path::absolute("/tmp/quoted name").unwrap())),
            ("lists/here.m3u", Some(here.join("lists").join("here.m3u"))),
        ][..],
    ));
    let n = tc.draw(gs::optional(gs::integers::<i64>().min_value(-3).max_value(5)));

    let texts =
        [typed_ids.join(","), typed_pairs.join(","), file.to_string(), n.map_or(String::new(), |n| n.to_string())];
    let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
    let read = filled(&mut f, &refs);
    if bad_pair {
        return assert_eq!(read, Err((1, "pick takes KEY=VALUE, not \"nokey\"".into())), "{texts:?}");
    }
    if let Some(n) = n.filter(|n| *n < 1) {
        return assert_eq!(read, Err((3, format!("n: {n} is less than the minimum of 1"))), "{texts:?}");
    }
    let read = read.unwrap_or_else(|e| panic!("{texts:?}: {e:?}"));
    let mut want = Map::new();
    if !ids.is_empty() {
        want.insert("ids".into(), json!(ids));
    }
    if !pairs.is_empty() {
        let mut picked = Map::new();
        for (k, v) in &pairs {
            picked.insert(k.to_string(), json!(v));
        }
        want.insert("pick".into(), Value::Object(picked));
    }
    if let Some(p) = file_is {
        want.insert("file".into(), json!(p.display().to_string()));
    }
    if let Some(n) = n {
        want.insert("n".into(), json!(n));
    }
    assert_eq!(read, Value::Object(want), "{texts:?}");
}

/// Any click on a form: a left click on a field's row selects it, one elsewhere in the form
/// keeps the field selected, one outside closes it; the wheel and other buttons change nothing.
/// Enter with a field that's needed left empty selects it and says so under the fields.
#[hegel::test(test_cases = 100)]
fn prop_a_click_selects_the_field_under_it_or_closes_the_form(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use ratatui::crossterm::event::{MouseButton, MouseEventKind};
    let (mut app, _dir) = blank(View::Library);
    let names = ["alpha", "bravo", "charlie"];
    let f = form(
        json!({"type": "object", "required": ["alpha"], "properties": {"alpha": {"type": "string"}, "bravo": {"type": "boolean"}, "charlie": {"type": "string", "enum": ["x", "y"]}}}),
    );
    app.modal = Some(Modal::Form(f));
    let mut selected = 0;
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(6)) {
        let kind = tc.draw(gs::sampled_from(
            &[
                LEFT,
                LEFT,
                MouseEventKind::ScrollDown,
                MouseEventKind::Down(MouseButton::Right),
                MouseEventKind::Up(MouseButton::Left),
            ][..],
        ));
        // A field's row, the form's title (on its border) or the top corner, outside it.
        let target = tc.draw(gs::integers::<usize>().max_value(names.len() + 1));
        let at = match target {
            i if i < names.len() => spot(&mut app, names[i]),
            i if i == names.len() => spot(&mut app, "Do it"),
            _ => (0, 0),
        };
        mouse(&mut app, kind, at);
        match (kind == LEFT, target) {
            (true, i) if i > names.len() => return assert!(app.modal.is_none(), "closed by a click outside"),
            (true, i) if i < names.len() => selected = i,
            _ => {}
        }
        let Some(Modal::Form(f)) = &app.modal else { panic!("closed by {kind:?} on {target}") };
        assert_eq!(f.selected, selected, "{kind:?} on {target}");
    }
    key(&mut app, KeyCode::Enter);
    let Some(Modal::Form(f)) = &app.modal else { panic!("closed by enter") };
    assert_eq!((f.selected, f.error.as_deref()), (0, Some("alpha is needed")));
    let s = screen(&mut app, 120, 30);
    assert!(s.contains("⚠ alpha is needed"), "{s}");
}
