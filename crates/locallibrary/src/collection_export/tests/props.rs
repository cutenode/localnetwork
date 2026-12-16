//! Hegel properties for exporting a queue arranged in the player (`collection_export::queued`).

use hegel::generators as gs;

use super::*;

/// The collection's live tracks a queue can name, by id and title, and one it no longer has.
const QUEUED: [(u32, &str); 4] =
    [(84935471, "One More Time"), (205356547, "Never Grow Old"), (4, "Only Here"), (99, "")];

/// Any queue, its path any folders deep with blank names among them, of tracks in any order, some
/// queued twice or gone from the collection: it's refused with playlists or all, without a name, or
/// with none of its tracks in the collection. Otherwise it exports as one playlist in the folders
/// its path names, its tracks in the order first queued (those whose audio is here), saying how
/// many are gone; and exporting again with nothing chosen writes the same queue.
#[hegel::test(test_cases = 8)]
fn prop_a_queue_exports_as_one_playlist_in_its_order_or_says_why_not(tc: hegel::TestCase) {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let parts = tc.draw(gs::vecs(gs::sampled_from(vec!["Sets", "Friday", " ", "Late night"])).min_size(1).max_size(3));
    let playlist = parts.join("/");
    let tracks = tc.draw(gs::vecs(gs::sampled_from(QUEUED.map(|q| q.0).to_vec())).min_size(1).max_size(6));
    let queue = QueueExport { playlist: playlist.clone(), tracks: tracks.clone() };
    let mut opts = CollectionExportOptions { queue: Some(queue.clone()), ..Default::default() };
    match tc.draw(gs::integers::<u8>().max_value(9)) {
        0 => opts.all = true,
        1 => opts.playlists = vec!["Shows/Friday".into()],
        _ => {}
    }
    let planned = plan(&pc.collection(), &pc.cloud(), &target, &opts, true, &Ctx::silent());

    let names: Vec<&str> = parts.iter().map(|p| p.trim()).filter(|p| !p.is_empty()).collect();
    let mut first = Vec::new();
    for id in &tracks {
        if !first.contains(id) {
            first.push(*id);
        }
    }
    let gone = first.iter().filter(|id| **id == 99).count();
    let refusal = match () {
        _ if opts.all || !opts.playlists.is_empty() => Some("a queue is exported on its own"),
        _ if names.is_empty() => Some("the queue's playlist needs a name"),
        _ if gone == first.len() => Some("none of the queue's tracks are in rekordbox's collection"),
        _ => None,
    };
    if let Some(why) = refusal {
        let e = planned.unwrap_err().to_string();
        assert!(e.contains(why), "{e} should say {why}");
        return;
    }
    let planned = planned.unwrap();
    assert_eq!(planned.playlists, std::slice::from_ref(&playlist));
    assert_eq!(planned.queue.as_ref(), Some(&queue));
    let said = format!("{gone} queued track(s) aren't in rekordbox's collection any more");
    assert_eq!(planned.warnings.contains(&said), gone > 0, "{:?}", planned.warnings);

    // Only Here's audio isn't on this computer: it's left out, the rest in the order first queued.
    let titles: Vec<&str> = first
        .iter()
        .filter_map(|id| QUEUED.iter().find(|q| q.0 == *id && ![4, 99].contains(id)))
        .map(|q| q.1)
        .collect();
    let lib = &planned.library;
    let (folders, lists): (Vec<_>, Vec<_>) = lib.playlists.iter().partition(|p| p.is_folder);
    assert_eq!(folders.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), names[..names.len() - 1]);
    let [list] = &lists[..] else { panic!("one playlist: {lists:?}") };
    assert_eq!(lib.playlist_path(list.id), names.join("/"));
    let order: Vec<&str> =
        list.track_ids.iter().map(|id| lib.tracks.iter().find(|t| t.id == *id).unwrap().title.as_str()).collect();
    assert_eq!(order, titles);
    assert_eq!(planned.tracks, titles.len());

    // Exported, the target remembers the queue, and exporting again with nothing chosen writes it.
    apply(&planned, &mut target, None, &Ctx::silent()).unwrap();
    assert_eq!(record(&target).unwrap().unwrap().queue, Some(queue.clone()));
    let again = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert_eq!((again.playlists, again.queue), (vec![playlist], Some(queue)));
}
