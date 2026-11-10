/**
 * Ways a recall judge run fails. Infrastructure raises the first two while running the model and the
 * judge feature raises the third while decoding its answer, so they sit below both. The hooks swallow
 * all three; only `hook preview` shows them.
 */
import { Data } from "effect";

/** The model process couldn't start, exited non-zero, or reported an error. */
export class RecallJudgeRunFailed extends Data.TaggedError("RecallJudgeRunFailed")<{
  readonly problem: string;
}> {
  override get message() {
    return `The recall judge failed: ${this.problem}`;
  }
}

/** The judge had no answer within its deadline and was stopped. */
export class RecallJudgeTimedOut extends Data.TaggedError("RecallJudgeTimedOut")<{
  readonly deadlineMs: number;
}> {
  override get message() {
    return `The recall judge gave no answer within ${Math.round(this.deadlineMs / 1000)} seconds.`;
  }
}

/** The judge answered, but not in the shape its schema asked for. */
export class RecallJudgeOutputInvalid extends Data.TaggedError("RecallJudgeOutputInvalid")<{
  readonly problem: string;
}> {
  override get message() {
    return `The recall judge's answer couldn't be read: ${this.problem}`;
  }
}
