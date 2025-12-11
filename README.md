# Voice Chef — Chrome Extension

## What it does
- Injects a small "Voice Chef" button above the ingredients block of pages that use WPRM-style markup.
- User clicks the button to enable listening (user gesture required for SpeechRecognition API).
- User says the wake word **hey chef** followed by one of the allowed commands:
  - "Scroll to step 5" — scroll step 5 near top of viewport (medium speed)
  - "Scroll to the ingredients" — scroll ingredients heading to top (very fast)
  - "Scroll up" / "Scroll down" — scroll half viewport up or down (medium speed)

## Security & privacy notes
- The extension does **not** send audio or transcripts off the device. It uses the browser's built-in SpeechRecognition.
- The extension only starts listening after a direct user gesture (clicking the injected button), in accordance with browser security.

## Installation (developer mode)
1. Save the files in a folder `voice-chef`.
2. Open `chrome://extensions/` in Chrome.
3. Enable "Developer mode".
4. Click "Load unpacked" and select the `voice-chef` folder.
5. Visit a WordPress site with WPRM recipes, locate the injected "Voice Chef" button above the ingredients, and click it once to enable listening.

## Testing checklist
- Confirm button appears directly above ingredients.
- Click button once. Speak: "hey chef, scroll to step 2".
- Observe the page scrolls so step 2 is near the top.
- Test "hey chef scroll to the ingredients".
- Test "hey chef scroll down" and "hey chef scroll up".

## Limitations and future improvements
- Selector heuristics are intentionally conservative but might fail on heavily customized themes. You can improve selectors for your site.
- The Web Speech API availability differs across browsers (Chrome/Chromium recommended).
- Additional NLP could be added to accept more natural phrases and synonyms.