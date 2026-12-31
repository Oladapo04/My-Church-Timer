# Big Screen Timer

A countdown timer and clock for churches and events. The time fills a second screen or projector while you run it from a control window or a phone.

## Using it

1. Connect the projector or second screen, then open the app. The big screen fills it by itself. In Windows, press Windows key + P and choose **Extend**, so the controls stay on your own screen.
2. In the control window, set the minutes and press **Start**.
3. **Full screen** and **Leave full screen** in the control window change the big screen. With only one screen, Esc on the big screen also leaves full screen. F11 switches it either way.
4. Closing the control window closes the app.

What it can do:

- **Shrinking bar.** A bar under the time shortens as the time runs down, in the same colour as the time.
- **Overtime.** After zero it counts up in red. Untick "Keep counting up after zero" to stop at TIME UP! instead.
- **Run sheet.** List the parts of the service with their times, then press **Next** to move from one to the next. The name shows above the time. It never moves on by itself: if a part runs over, it counts up until you press Next. You make the list on the computer, and phones can run it.
- **Messages.** Show words such as "Wrap up" under the time. Everyone who can see the screen sees them.
- **Count down to a time of day**, such as 10:00, with your own words above it. It ends at 00:00. Pressing Start then begins the normal timer.
- **Your logo and colours.** Choose a PNG, JPG, GIF or WebP picture of up to 25 MB.
- **Phone control.** Off until you switch it on. Scan the code, or type the address and PIN, on a phone on the same Wi-Fi.

Settings are remembered between runs, and the screen is kept awake while the app is open.

### About phone control

- A phone can run the timer, run sheet, clock, warnings and messages. It cannot close the app or change the run sheet list, logo, colours or PIN.
- Five wrong PINs lock that device out for a minute. **Change PIN** disconnects every phone.
- The connection is not encrypted, and anyone on the same network can open the page that shows the time. Use your own Wi-Fi rather than a public one.

## Working on the code

Needs Node.js 22.12 or later.

```
npm install
npm start          # run the app
npm test           # timer, server and settings tests
npm run smoke      # start the real app, check that it counts down, then quit
npm run dist       # build the Windows installer and zip into dist/
```

- `src/timer.js`: the countdown itself
- `src/server.js`: carries commands between the windows and phones
- `src/settings.js`: remembers settings
- `src/main.js`: the app's windows
- `src/public/`: the control and display pages

Every pull request is tested and built on Windows by GitHub Actions. The installer is attached to that run.

To publish a new version, change the version in `package.json`, rewrite `RELEASE_NOTES.md`, and merge to `main`. GitHub tests it, builds it and puts it on the Releases page.
