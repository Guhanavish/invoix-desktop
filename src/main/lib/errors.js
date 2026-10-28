'use strict';

class StartupError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'StartupError';
    this.code = code;
    this.detail = detail;
  }
}

module.exports = {
  StartupError
};
