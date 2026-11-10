/** Ways one `claude -p` run fails. The recall judge is its caller; `hook preview` shows these, the live hook logs them. */
import { Data } from "effect";

/** The process couldn't start, exited non-zero, or reported an error. */
export class HeadlessClaudeRunFailed extends Data.TaggedError("HeadlessClaudeRunFailed")<{
  readonly problem: string;
}> {
  override get message() {
    return `The headless claude run failed: ${this.problem}`;
  }
}

/** No answer within the run's deadline, so it was stopped. */
export class HeadlessClaudeTimedOut extends Data.TaggedError("HeadlessClaudeTimedOut")<{
  readonly deadlineMs: number;
}> {
  override get message() {
    return `The headless claude run gave no answer within ${Math.round(this.deadlineMs / 1000)} seconds.`;
  }
}

/** It answered, but not in the shape the caller's schema asked for. */
export class HeadlessClaudeOutputInvalid extends Data.TaggedError("HeadlessClaudeOutputInvalid")<{
  readonly problem: string;
}> {
  override get message() {
    return `The headless claude run's answer couldn't be read: ${this.problem}`;
  }
}
