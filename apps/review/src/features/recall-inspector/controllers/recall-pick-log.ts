import { createServerFn } from "@tanstack/react-start";
import { Schema } from "effect";

import { loadRecallPickLog } from "../service/recall-inspector.ts";

export const fetchRecallPickLog = createServerFn({ method: "GET" })
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ limit: Schema.optionalKey(Schema.Int) })))
  .handler(({ data }) => loadRecallPickLog(data));
