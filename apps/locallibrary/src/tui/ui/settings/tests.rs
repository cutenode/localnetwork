//! The Settings dialog drawn, 80 and 160 columns wide.

use ratatui::crossterm::event::KeyCode;

use crate::tui::app::App;
use crate::tui::app::testing::{app_with, key, library, press};

use super::super::screen;

fn opened() -> (App, tempfile::TempDir) {
    let (mut app, dir) = app_with(library());
    press(&mut app, ":settings\n");
    (app, dir)
}

/// From 80 columns the sections run down the side, beside the section's settings; at 60 the
/// section is one line over them. Either way the keys are on the border and what's selected is told of under it.
#[test]
fn the_sections_are_beside_the_settings_or_one_line_over_them() {
    let (mut app, _dir) = opened();
    let wide = screen(&mut app, 160, 45);
    let line = wide.lines().find(|l| l.contains("Colours")).unwrap();
    assert!(line.contains("Looks"), "the side list is on the same row:\n{wide}");
    assert!(wide.contains("Players") && wide.contains("Keys"), "{wide}");
    assert!(wide.contains("as the terminal says"), "{wide}");
    assert!(wide.contains("LOCALLIBRARY_COLOR still wins"), "{wide}");
    assert!(wide.contains("esc close"), "{wide}");
    let eighty = screen(&mut app, 80, 24);
    let line = eighty.lines().find(|l| l.contains("Colours")).unwrap();
    assert!(line.contains("Looks") && line.contains("‹ as the terminal says ›"), "{eighty}");
    let narrow = screen(&mut app, 60, 24);
    assert!(narrow.contains("‹ Looks ›"), "{narrow}");
}

/// The choice selected has ‹ › round it, its value starting where every other value does.
#[test]
fn the_choice_selected_doesnt_move() {
    let (mut app, _dir) = opened();
    let drawn = screen(&mut app, 160, 45);
    let col = |line: &str, s: &str| line.find(s).map(|i| line[..i].chars().count());
    let colours = drawn.lines().find(|l| l.contains("Colours")).unwrap();
    let icons = drawn.lines().find(|l| l.contains("Icons")).unwrap();
    assert_eq!(col(colours, "as the terminal says"), col(icons, "for this terminal"), "{drawn}");
    assert!(colours.contains("‹ as the terminal says ›"), "{drawn}");
}

/// While searching, the matches are under their sections' names, and esc clears.
#[test]
fn a_search_is_under_the_sections_names() {
    let (mut app, _dir) = opened();
    press(&mut app, "lock");
    let drawn = screen(&mut app, 160, 45);
    assert!(drawn.contains("Players · Player"), "{drawn}");
    assert!(drawn.contains("Needle Lock") && drawn.contains("esc clear"), "{drawn}");
    let narrow = screen(&mut app, 60, 24);
    assert!(narrow.contains("2 found"), "at 60 columns the line over them counts what's found:\n{narrow}");
    press(&mut app, "zzqx");
    assert!(screen(&mut app, 160, 45).contains("No setting has those words."));
    key(&mut app, KeyCode::Esc);
}

/// Whatever's pressed, at whatever width: the selection stays on a row that's shown (or the
/// first, with none), the section on one that's listed, what's drawn names the dialog, and each My
/// Settings row shows what the vault's profile holds (or the default). Enter on a row that opens
/// something closes the dialog, and esc with nothing typed does too.
#[hegel::test(test_cases = 40)]
fn prop_the_settings_dialog_keeps_its_place_and_shows_what_is_kept(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::Vault;
    use locallibrary::settings::SCHEMA;

    use crate::tui::icons;
    use crate::tui::keybinds::manifests;
    use crate::tui::settings::{Kind, Set, rows, sections};
    use crate::tui::theme;

    const KEYS: [KeyCode; 14] = [
        KeyCode::Up,
        KeyCode::Down,
        KeyCode::Left,
        KeyCode::Right,
        KeyCode::Tab,
        KeyCode::BackTab,
        KeyCode::Enter,
        KeyCode::PageDown,
        KeyCode::PageUp,
        KeyCode::Home,
        KeyCode::End,
        KeyCode::Backspace,
        KeyCode::Char('o'),
        KeyCode::Esc,
    ];
    let (tier, set) = (theme::chosen_tier(), icons::chosen());
    let (mut app, _dir) = opened();
    let plugins = manifests();
    let n_sections = sections(&plugins).len();
    let presses = tc.draw(gs::vecs(gs::sampled_from(&KEYS[..])).max_size(30));
    for code in presses {
        let screen_ = app.settings.as_ref().unwrap();
        let shown = rows(screen_, &plugins);
        let (typed, before) = (screen_.query.clone(), shown.get(screen_.row).map(|r| r.kind.clone()));
        let opens = !screen_.on_sections && matches!(before, Some(Kind::Run(_) | Kind::Form(_)));
        key(&mut app, code);
        let Some(screen_) = app.settings.as_ref() else {
            assert!(
                (code == KeyCode::Enter && opens) || (code == KeyCode::Esc && typed.is_empty()),
                "only enter on a row that opens something, or esc with nothing typed, closes it ({code:?})"
            );
            break;
        };
        let shown = rows(screen_, &plugins);
        assert!(screen_.row < shown.len().max(1), "row {} of {}", screen_.row, shown.len());
        assert!(screen_.section < n_sections);
        let profile = Vault::open(&app.vault_root).ok().and_then(|v| v.settings_profile().ok()).unwrap_or_default();
        for r in &shown {
            if let Kind::Choice { set: Set::MySetting(k), .. } = &r.kind {
                let d = SCHEMA.iter().find(|d| d.key == *k).unwrap();
                let id = profile.base.get(*k).map_or(d.default, String::as_str);
                let want = d.choices.iter().find(|c| c.id == id).unwrap().label;
                assert_eq!(r.value, want, "{k} shows what's kept");
            }
        }
        let w = tc.draw(gs::sampled_from(&[50u16, 60, 80, 120, 160][..]));
        let drawn = screen(&mut app, w, 30);
        assert!(drawn.contains("Settings"), "{drawn}");
    }
    theme::choose_tier(tier);
    icons::choose(set);
}
