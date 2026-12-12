/** A setting or layout the spec refuses: no file is written. The message names the rule and the setting. */
export class Refusal extends Error {
  constructor(readonly rule: string, message: string) {
    super(`${rule}: ${message}`);
  }
}
