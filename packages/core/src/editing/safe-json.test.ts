import { describe, expect, it } from "vitest";
import { editArray, editEnum, editJSONProblems, editNumber, editObject, validateEditJSON } from "./safe-json";

const schema = editObject({ mode: editEnum(["fill", "fit"]), crop: editObject({ width: editNumber(0, 1) }), times: editArray(editNumber(0, 10), 2) }, ["mode"]);

describe("edit JSON problems", () => {
  it("lists everything that is wrong at once, with what is accepted", () => {
    expect(editJSONProblems({ mode: "stretch", crop: { width: 640, depth: 1 }, times: [1, 2, 3] }, schema)).toEqual([
      "$.mode: unsupported value, use one of fill, fit",
      "$.crop.width: number is outside the supported range (0 to 1)",
      "$.crop.depth: unsupported property (accepted here: width)",
      "$.times: invalid or oversized array (a list of at most 2)",
    ]);
  });

  it("agrees with the validator, which stops at the first one", () => {
    for (const value of [{ mode: "fill" }, {}, { mode: "fill", crop: null }, { mode: "fit", times: [11] }, null, JSON.parse('{"mode":"fit","__proto__":{}}')]) {
      const [first] = editJSONProblems(value, schema);
      if (first) expect(() => validateEditJSON(value, schema)).toThrow(first); else expect(() => validateEditJSON(value, schema)).not.toThrow();
    }
  });

  it("reports no more than asked for", () => {
    expect(editJSONProblems({ a: 1, b: 2, c: 3 }, schema, 2)).toHaveLength(2);
  });
});
