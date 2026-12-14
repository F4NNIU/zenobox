import { setPrefs } from "./prefs";

// Tests read the app in English, whatever language this computer is set to.
setPrefs({ language: "en" });

// Shortcut tests name keys as they are on a non-Apple keyboard (Ctrl is Mod).
// Node reports "MacIntel" on macOS, so pin the platform before shortcuts.ts
// reads it: the same expectations must hold on every machine.
Object.defineProperty(navigator, "platform", { value: "Linux x86_64", configurable: true });
