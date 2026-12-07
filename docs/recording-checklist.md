# Recording day checklist

For the demo video in `docs/video-script.md`. Tick as you go.

## Setup (about 15 min)

- [ ] **Window.** Use a Chrome **Guest** window (profile icon > Guest), or Incognito. It starts empty each time: no bookmarks, no extensions, and no sensor types learned in an earlier take.
- [ ] **Address.** Open `https://0xe16.github.io/sdi-12-automation/`.
- [ ] **Size.** Use a 1920×1080 screen if you can, with Chrome maximised and zoom at 100% (Ctrl+0). Light mode.
- [ ] **Quiet screen.** Turn on Windows Focus / Do not disturb, close chat apps and other tabs, and hide the taskbar clock if you can.
- [ ] **Recorder.** In OBS Studio, set up a Window Capture of Chrome at 1920×1080, 30 fps, with the microphone muted (voice is recorded separately). Or use the Xbox Game Bar: Win+G, then Win+Alt+R to start and stop.
- [ ] **Microphone.** Use a headset or USB microphone in a quiet room, with a test recording of one sentence played back.
- [ ] **Practice run.** Do one full run through the script off camera, then close the Guest window and open a new one.

## Before every take

- [ ] Open a **new Guest window**. The app starts with no sensor types, and a new Guest window makes sure it forgets the ones named in the last take; otherwise shots 7 and 8b ("Name its values") won't appear.
- [ ] Keep the mouse still at the start, and move it slowly while recording.
- [ ] Stay on each screen for as long as its narration in the script, counting it in your head. You'll trim later; you can't add time you didn't record.

## Order of takes

1. **Part 1, shots 1–19** (guided). One take; about 6 minutes of screen time with the pauses.
2. **Part 2, shots 20–26** (Advanced). Straight after Part 1 in the same window, or in a new take: practice setup, Keep these sensors, That's all my sensors, Continue, Send, then the Advanced tab.
3. **Part 3, shots 27–28** (optional, real node).
4. **Closing, shot 29.** Needs the setup file saved in shot 18, so record it in the same window as Part 1–2 (or keep that file). In the file picker, only the Downloads folder and the file name should be visible: no other personal folders or files.
5. **Voice.** Record per part, reading the script, in Clipchamp (Record & create > Voiceover) or the Windows Sound Recorder. Re-read any sentence you trip on; cut the mistakes later.

## Real-node clip (Part 3): keep private things out of shot

- [ ] The node's **label**. It shows the DevEUI and often the PIN. Turn the node so the label faces away from the phone.
- [ ] The **Bluetooth list**, which names nodes by DevEUI. Cut it, or blur it.
- [ ] The **connection pill** in the header and the **Node ID** field, which show the DevEUI. Blur them.
- [ ] The **console**, which shows the DevEUI. Keep it closed.
- [ ] Typing the **PIN**. The box shows dots, but don't film the keyboard.
- [ ] Before sharing the video, watch Part 3 once only for these.

## Editing (Clipchamp)

- [ ] Put the screen recording on the timeline, with the voice above it.
- [ ] Trim each shot to match its narration. Speed up nothing in Parts 1–2 (the practice node is already quick). In Part 3, speed up or cut the wait after the button press, with a caption such as "about 20 seconds later".
- [ ] Captions: Clipchamp > Captions > Turn on auto captions, then read them through and fix sensor names and terms (SDI-12, Solyx, ThingsBoard, The Things Stack).
- [ ] The address as a caption for the last 5 seconds.
- [ ] Export at 1080p.

## After the first draft

- [ ] Watch it once with the sound off (do the captions carry it?) and once without looking (does the voice carry it?).
- [ ] Note what to change, with the time in the video, and share the notes.
