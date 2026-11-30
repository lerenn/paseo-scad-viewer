import { describe, expect, it } from "vitest";
import { parseParams, validateOverrides } from "./params";

const source = `// header
part = "assembly"; // [assembly, lid, side:Side panel]
rail_units = 9; // [3,4,5]
width = 5; // [1:10]
height = 3;
module m() {}
other = "x"; // [a, b]
`;

describe("customizer parameters", () => {
  it("reads choice lists above the first module only", () => {
    const params = parseParams(source);
    expect(params.map((p) => p.name)).toEqual(["part", "rail_units"]);
    expect(params[0]!.options).toEqual([
      { label: "assembly", value: '"assembly"' },
      { label: "lid", value: '"lid"' },
      { label: "Side panel", value: '"side"' },
    ]);
    expect(params[1]!.options.map((o) => o.value)).toEqual(["3", "4", "5"]);
  });
  it("accepts only listed values", () => {
    const params = parseParams(source);
    expect(validateOverrides(params, { part: '"lid"', rail_units: "99", evil: "1", width: "2" })).toEqual({ part: '"lid"' });
  });
});
