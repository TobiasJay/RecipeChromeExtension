// Voice Chef - content script
// Secure, user-gesture activated speech recognition for recipe pages

(function () {
  'use strict';

  // -------- Configuration --------
  const WAKE_WORD = 'chef';
  const DURATIONS = {
    very_fast: 200, // ms
    medium: 600
  };
  const SCROLL_STEP_PIXELS = Math.round(window.innerHeight / 2);

  function animateScrollTo(targetY, duration = DURATIONS.medium) {
    const startY = window.scrollY || window.pageYOffset;
    const diff = targetY - startY;
    if (Math.abs(diff) < 5) return; // already there
    const start = performance.now();

    function step(now) {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / duration);
      // ease in-out cubic
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      window.scrollTo(0, Math.round(startY + diff * eased));
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function scrollToElementTop(el, duration = DURATIONS.medium) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const targetY = Math.max(0, window.scrollY + rect.top - 8); // small offset
    animateScrollTo(targetY, duration);
    return true;
  }

  
  // Returns an array of ingredients: { amount, unit, name, notes }
  function findIngredientsList() {
    const ingredients = Array.from([]);
    const container = document.querySelector('.wprm-recipe-ingredients-container');
    const items = container.querySelectorAll('ul.wprm-recipe-ingredients li');
    for (const el of items) {
      const amount = el.querySelector('.wprm-recipe-ingredient-amount')?.textContent.trim() || '';
      const unit = el.querySelector('.wprm-recipe-ingredient-unit')?.textContent.trim() || '';
      const name = el.querySelector('.wprm-recipe-ingredient-name')?.textContent.trim() || '';
      const notes = el.querySelector('.wprm-recipe-ingredient-notes')?.textContent.trim() || '';
      ingredients.push({ amount, unit, name, notes });
    }
    return ingredients;
  }

  // TODO find which of these is finding the container.
  function findIngredientsContainer() {
    // common WPRM classes and heuristics
    const selector = '[class*="wprm-recipe-ingredients-container"]';

    // try explicit containers first
    const el = document.querySelector(selector);
    if (el) {
      return el;
    }
    // maybe better error handling later...
    return null;
  }

  function findInstructionSteps() {
    // Try WPRM instruction containers; return array of step elements
    const trySelectors = [
      '[class*="wprm-recipe-instruction"]',
      '[class*="wprm-recipe-instructions"] li',
      '[class*="wprm-recipe-instructions"]',
      '[class*="wprm-recipe-step"]',
      '[class*="instructions"] li',
      'ol[class*="instructions"] li',
      'ul[class*="instructions"] li'
    ];

    for (const sel of trySelectors) {
      const nodes = document.querySelectorAll(sel);
      if (nodes && nodes.length > 0) return Array.from(nodes);
    }

    // fallback: try to find an ordered list near heading 'Directions' or 'Instructions'
    const headings = document.querySelectorAll('h2,h3,h4');
    for (const h of headings) {
      try {
        if (/directions|instructions|method|preparation/i.test(h.innerText)) {
          const list = h.nextElementSibling && (h.nextElementSibling.querySelectorAll('li') || h.nextElementSibling);
          if (list && list.length) return Array.from(list);
        }
      } catch (e) {}
    }

    return [];
  }

  // -------- UI Injection --------
  function createToggleButton() {
    const wrapper = document.createElement('div');
    wrapper.className = 'vc-toggle-wrapper';
    wrapper.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      z-index: 999999;
      background: white;
      border: 2px solid #333;
      border-radius: 8px;
      padding: 12px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      display: flex;
      flex-direction: column;
      gap: 8px;
      align-items: center;
      max-width: 200px;
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vc-toggle-btn';
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '🎙️ Voice Chef';
    btn.style.cssText = `
      cursor: pointer;
      padding: 8px 16px;
      background: #4CAF50;
      color: white;
      border: none;
      border-radius: 4px;
      font-weight: bold;
      font-size: 14px;
      width: 100%;
    `;

    const status = document.createElement('span');
    status.className = 'vc-status';
    status.textContent = 'off';
    status.style.cssText = `
      font-size: 12px;
      color: #666;
      text-align: center;
      word-wrap: break-word;
      max-width: 100%;
    `;

    wrapper.appendChild(btn);
    wrapper.appendChild(status);
    return { wrapper, btn, status };
  }

  function insertFloatingButton() {
    // Check if already exists
    if (document.querySelector('.vc-toggle-wrapper')) return null;
    if (!document.querySelector('.wprm-recipe-container')) return null; // no recipe found

    const { wrapper, btn, status } = createToggleButton();
    document.body.appendChild(wrapper);

    return { wrapper, btn, status };
  }

  // -------- Speech Recognition Controller --------
  function createRecognitionController({ onCommand, btn, status }) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return null;

    const recognition = new SpeechRecognition();
    recognition.continuous = true; // continuous to pick wake word + command
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    let isListening = false;
    let awaitingConfirmation = false;
    let waitingForCommand = false;
    let commandTimeout = null;
    const COMMAND_WAIT_TIME = 3000; // 3 seconds

    function enterWaitingMode() {
      waitingForCommand = true;
      
      // Visual feedback
      if (btn) {
        btn.style.animation = 'vc-pulse 0.5s ease-in-out infinite';
        btn.style.background = '#FF9800'; // Orange color for waiting state
      }
      if (status) {
        status.textContent = 'heard! waiting for command...';
      }

      // Clear any existing timeout
      if (commandTimeout) clearTimeout(commandTimeout);

      // Set timeout to exit waiting mode
      commandTimeout = setTimeout(() => {
        exitWaitingMode();
      }, COMMAND_WAIT_TIME);
    }

    function exitWaitingMode() {
      waitingForCommand = false;
      
      // Clear timeout if it exists
      if (commandTimeout) {
        clearTimeout(commandTimeout);
        commandTimeout = null;
      }

      // Reset visual feedback only if still listening
      if (isListening) {
        if (btn) {
          btn.style.animation = '';
          btn.style.background = '#f44336'; // Red (listening state)
        }
        if (status) {
          status.textContent = 'listening (say "chef")';
        }
      } else if (btn){
        // Just remove animation if not listening
        btn.style.animation = '';
      }
    }

    // Add pulse animation style
    if (!document.getElementById('vc-pulse-style')) {
      const style = document.createElement('style');
      style.id = 'vc-pulse-style';
      style.textContent = `
        @keyframes vc-pulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.05); }
        }
      `;
      document.head.appendChild(style);
    }

    recognition.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; ++i) {
        const r = ev.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim().toLowerCase();
          console.debug('VoiceChef heard:', text);

          // Handle confirmation mode
          if (awaitingConfirmation) {
            if (/\bconfirm\b/.test(text)) {
              awaitingConfirmation = false;
              onCommand({ type: 'confirm_turnoff' });
              return;
            } else if (/\bcancel\b/.test(text)) {
              awaitingConfirmation = false;
              onCommand({ type: 'cancel_turnoff' });
              return;
            }
            // If neither confirm nor cancel, stay in confirmation mode
            return;
          }

          // If in waiting mode, treat entire text as command
          if (waitingForCommand) {
            exitWaitingMode();
            const result = handleCommandText(text, onCommand);
            if (result?.awaitConfirmation) {
              awaitingConfirmation = true;
            }
            return;
          }

          // look for wake word
          const idx = text.indexOf(WAKE_WORD);
          if (idx >= 0) {
            const after = text.slice(idx + WAKE_WORD.length).trim();
            if (after.length > 0) {
              const result = handleCommandText(after, onCommand);
              if (result?.awaitConfirmation) {
                awaitingConfirmation = true;
              }
            } else {
              // Wake word detected alone - enter waiting mode
              enterWaitingMode();
            }
          }
        }
      }
    };

    recognition.onend = () => {
      // If user left listening mode on, restart automatically to keep listening
      if (isListening) {
        try { recognition.start(); } catch (e) { console.warn('Restart failed', e); }
      }
    };

    recognition.onerror = (ev) => {
      console.warn('Speech recognition error', ev);
    };

    function start() {
      if (isListening) return;
      try {
        recognition.start();
        isListening = true;
      } catch (e) {
        console.warn('Recognition start failed', e);
      }
    }
    function stop() {
      if (!isListening) return;
      try { recognition.stop(); } catch (e) { console.warn(e); }
      isListening = false;
      awaitingConfirmation = false;
      exitWaitingMode();
    }

    function resetConfirmation() {
      awaitingConfirmation = false;
      exitWaitingMode();
    }

    return { start, stop, resetConfirmation, isListening: () => isListening };
  }

  function handleCommandText(text, onCommand) {
    // Allowed commands:
    // "turn off" - initiate turn off sequence
    // "scroll to step 5"
    // "scroll to the ingredients"
    // "scroll up" / "scroll down"
    // "how much/many [ingredient]..."

    text = text.toLowerCase();

    // Check for turn off command
    if (/turn\s*off/.test(text)) {
      onCommand({ type: 'turnoff' });
      return { awaitConfirmation: true };
    }

    // TODO add step handling for steps above actual number of steps (and probably above 20)
    // step N
    const mStep = text.match(/step\s*(\d+)/i) || text.match(/step\s*number\s*(\d+)/i);
    if (mStep) {
      const n = Number.parseInt(mStep[1], 10);
      if (!Number.isNaN(n)) {
        onCommand({ type: 'step', index: n });
        return;
      }
    }

    if (/ingredients?/.test(text)) {
      onCommand({ type: 'ingredients' });
      return;
    }

    if (/instructions?/.test(text)) {
      onCommand({ type: 'instructions' });
      return;
    }

    if (/scroll\s*(up|down)/.test(text)) {
      const dir = text.includes('up') ? 'up' : 'down';
      onCommand({ type: 'scroll', dir });
      return;
    }

    // "how much/many [ingredient]"
    const mIngredient = text.match(/how\s*(much|many)\s+(.*)/i);
    if (mIngredient) {
      const ingredient = mIngredient[2].trim();
      onCommand({ type: 'check_ingredient', ingredient });
      return;
    }

    // very tolerant fallback: "go to step five" (words)
    const mWordStep = text.match(/step\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)/i);
    if (mWordStep) {
      const map = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20 };
      const n = map[mWordStep[1].toLowerCase()];
      if (n) {
        onCommand({ type: 'step', index: n });
        return;
      }
    }

    // otherwise ignore or optionally inform UI
    console.info('VoiceChef: command not recognized:', text);
  }

    // -------- Command Execution --------
    function handleTurnoff(statusEl) {
      if (statusEl) statusEl.textContent = 'say "confirm" to turn off or "cancel" to leave on';
    }

    function handleConfirmTurnoff(statusEl, controller, btn) {
      if (controller) controller.stop();
      if (btn) {
        btn.setAttribute('aria-pressed', 'false');
        btn.style.background = '#4CAF50';
      }
      if (statusEl) statusEl.textContent = 'off';
    }

    function handleCancelTurnoff(statusEl) {
      if (statusEl) statusEl.textContent = 'listening (say "chef")';
    }

    function handleIngredients(statusEl) {
      const ingredients = findIngredientsContainer();
      if (ingredients) {
        scrollToElementTop(ingredients, DURATIONS.very_fast);
        if (statusEl) statusEl.textContent = 'scrolled to ingredients';
      } else {
        if (statusEl) statusEl.textContent = 'ingredients not found';
      }
    }

    function handleInstructions(statusEl) {
      const steps = findInstructionSteps();
      if (steps && steps.length > 0) {
        scrollToElementTop(steps[0], DURATIONS.medium);
        if (statusEl) statusEl.textContent = 'scrolled to instructions';
      } else {
        if (statusEl) statusEl.textContent = 'instructions not found';
      }
    }

    function handleStep(cmd, statusEl) {
      const steps = findInstructionSteps();
      const idx = cmd.index - 1;
      if (steps && steps.length > idx && idx >= 0) {
        const el = steps[idx];
        scrollToElementTop(el, DURATIONS.medium);
        if (statusEl) statusEl.textContent = `scrolled to step ${cmd.index}`;
      } else {
        if (statusEl) statusEl.textContent = `step ${cmd.index} not found`;
      }
    }

    function handleScroll(cmd, statusEl) {
      const delta = cmd.dir === 'up' ? -SCROLL_STEP_PIXELS : SCROLL_STEP_PIXELS;
      const target = Math.max(0, Math.min(document.body.scrollHeight, window.scrollY + delta));
      animateScrollTo(target, DURATIONS.medium);
      if (statusEl) statusEl.textContent = `scrolled ${cmd.dir}`;
    }

    // TODO implement ingredient checking
    function handleCheckIngredient(cmd) {
      console.log(`Checking ingredient: ${cmd.ingredient}`);
      const ingredients = findIngredientsList();
      console.log('Ingredients:', ingredients);
    }

    function executeCommand(cmd, statusEl, controller, btn) {
      if (!cmd) return;
      console.log('Executing', cmd);

      const handlers = {
        'turnoff': () => handleTurnoff(statusEl),
        'confirm_turnoff': () => handleConfirmTurnoff(statusEl, controller, btn),
        'cancel_turnoff': () => handleCancelTurnoff(statusEl),
        'ingredients': () => handleIngredients(statusEl),
        'instructions': () => handleInstructions(statusEl),
        'step': () => handleStep(cmd, statusEl),
        'scroll': () => handleScroll(cmd, statusEl),
        'check_ingredient': () => handleCheckIngredient(cmd)
      };

      const handler = handlers[cmd.type];
      if (handler) handler();
    }

  // -------- Bootstrap --------
  function bootstrap() {
    const injection = insertFloatingButton();
    if (!injection) return;

    const { btn, status } = injection;

    const controller = createRecognitionController({ 
      onCommand: (cmd) => executeCommand(cmd, status, controller, btn),
      btn: btn,
      status: status
    });
    
    if (!controller) {
      btn.disabled = true;
      status.textContent = 'speech not supported';
      return;
    }

    let enabled = false;

    btn.addEventListener('click', () => {
      // Toggle listening mode
      enabled = !enabled;
      btn.setAttribute('aria-pressed', String(enabled));
      status.textContent = enabled ? 'listening (say "chef")' : 'off';
      btn.style.background = enabled ? '#f44336' : '#4CAF50';

      if (enabled) {
        controller.start();
      } else {
        controller.stop();
        controller.resetConfirmation();
      }
    });

    // keyboard accessibility: enter/space
    btn.addEventListener('keyup', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') btn.click();
    });

    // show a small console logger for debugging (can be removed in production)
    console.info('VoiceChef initialized. Click the Voice Chef button to enable voice commands.');
  }

  // Run when DOM is stable
  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootstrap);
    } else {
      // slight delay to allow plugins to render content
      setTimeout(bootstrap, 500);
    }
  } catch (e) {
    console.error('VoiceChef bootstrap failed', e);
  }
})();