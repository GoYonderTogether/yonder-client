# Apple Clock shortcuts

These three workflows target the Clock app through Apple Shortcuts. Alarm and Timer prompt for the time or duration. Stopwatch offers Start or Continue, Lap, Stop, and Reset in a menu.

| Shortcut name          | iOS action                  | URL after installing it                                                   |
| ---------------------- | --------------------------- | ------------------------------------------------------------------------- |
| Yonder Clock Alarm     | Create an alarm in Clock    | `shortcuts://x-callback-url/run-shortcut?name=Yonder%20Clock%20Alarm`     |
| Yonder Clock Timer     | Start a Clock timer         | `shortcuts://x-callback-url/run-shortcut?name=Yonder%20Clock%20Timer`     |
| Yonder Clock Stopwatch | Operate the Clock stopwatch | `shortcuts://x-callback-url/run-shortcut?name=Yonder%20Clock%20Stopwatch` |

Run `./build-and-sign.sh` on a Mac with Cherri available. The verified Cherri revision is `76c00d89dcc156b40da8b4ced5d206365b30762a`. Set `CHERRI` for a different executable path or `YONDER_SHORTCUT_SIGN_MODE=people-who-know-me` to use that signing mode. Apple validates the three generated workflows during signing. The script writes signed files to a private directory under `~/tmp`.

Transfer the three files to the iPhone, open each one in Shortcuts, then inspect and add it. Keep the names in the table if invoking them from the URL. A request to open a URL only hands control to Shortcuts. Watch the confirmation there and check the resulting object in Clock.

The source files compile and Apple signs the outputs. The dedicated iOS 27.2 simulator opened the import sheets, but the imported shortcuts showed no actions. This simulator has no launchable Clock app, so Clock execution requires a physical-device check. Until then, in the iPhone Shortcuts editor you can also create the three names above using its built-in Create Alarm, Start Timer, and Start Stopwatch actions.

The stopwatch template is for iPhone/iPad. Alarm and Timer use standard Clock actions which can also be tried on compatible macOS versions. macOS execution requires importing a shortcut first. The Yonder clock tools uses its own AlarmKit alerts and stopwatch, independent of these workflows.

[Apple Shortcuts URL callbacks](https://support.apple.com/en-ie/guide/shortcuts/apdcd7f20a6f/ios) · [Apple Shortcuts command-line signing](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac) · [Cherri](https://github.com/electrikmilk/cherri/tree/76c00d89dcc156b40da8b4ced5d206365b30762a)
