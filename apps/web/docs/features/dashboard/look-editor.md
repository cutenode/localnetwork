# The Look editor

Behind `themeEditor`, Look in the dashboard sidebar (`/dashboard/look`) gives someone's pages a theme: the `theme` on their `computer.localnetwork.profile` (`computer.localnetwork.defs#theme`). It opens on the look in use, or the site's without one, and Load a saved look switches between the two.

The controls sit beside the look's theme code: a swatch and a hex field for each color role in the dark palette, the light one or both, a name, a title font and the corners. Changing a control prints the code again, and typed or pasted code sets the controls, with each line it ignores or can't read listed under it. A color field left with a value it can't use goes back to the role's color and says why under it.

A preview beside the controls draws the owner's profile in the look, at the column's width or a phone's, inside the site's own header and footer, which a theme never restyles. A title font the site doesn't serve downloads only once a look uses it, in Latin and Latin Extended like the site's own faces.

Publish stays off, with a line beside it saying how many problems to fix, while the code has an error or a pair of colors misses its contrast (4.5:1 for every text color, the accent included since links draw in it), and each failing pair has a Fix that moves that one color to the nearest shade that passes, then puts focus on the next Fix or on Publish.

Publishing sends the code, which the server reads again and checks the same way, then writes it on the profile with the owner's own session over the version the editor opened on, keeping what the old look was copied from (`basedOn`). Remove look takes the `theme` off the profile the same way, after asking. Both show in the account's activity as a profile save. Screen readers hear the problem count when it changes, not the list.

A profile changed since says to copy the code before reloading, or to reload and remove again, someone without a profile is sent to set one up, and a session that ran out signs in again. A profile record that doesn't fit its lexicon says it needs fixing first, unless only its look doesn't fit, which Publish or Remove look replaces. Leaving with changes not published asks first.

Profile pages don't draw the theme yet (LOC-1221).

Known limit: `displayFont`, `corners` and `defaultScheme` are open `knownValues` in the lexicon, but the editor drops a value it doesn't know when it reads a theme, so republishing removes one another app wrote. No other app writes themes yet.
