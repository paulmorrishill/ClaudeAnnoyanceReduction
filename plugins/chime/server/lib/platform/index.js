'use strict';

// Selects the platform module for this operating system. Each module returns:
//   { clock: { idleMs() }, info: { idle_source, speech, notification },
//     announcer: { chime(), speak(text), notify(text) }, tray: null | { update(state), onAction(handler) },
//     start(): Promise, stop() }

function createPlatform(settings, log, options) {
  switch (process.platform) {
    case 'win32':
      return require('./win32').createPlatform(settings, log, options);
    case 'darwin':
      return require('./darwin').createPlatform(settings, log, options);
    default:
      return require('./linux').createPlatform(settings, log, options);
  }
}

module.exports = { createPlatform };
