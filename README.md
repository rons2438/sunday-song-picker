# Sunday Song Picker

Plainview Baptist Church — pick up to 4 songs for Sunday (Song 1, Song 2, Offering, Altar Call), then text the list.

Live: https://rons2438.github.io/sunday-song-picker/

- Search by title, artist or CCLI number anywhere in the name.
- Not in the list? Paste or upload the album art for the requested song.
- Share link: add `#to=<phone number>` so Messages opens addressed to the right person.
- The song list loads live from Firestore (`churchSongs/catalog`, public read-only); `songs.json` is the built-in fallback.
