import { describe, it, expect } from "vitest";
import { GraphQLParser } from "./graphql-parser.js";

describe("GraphQLParser braceless definitions", () => {
  const parser = new GraphQLParser();
  const content = [
    "scalar DateTime",
    "",
    "union SearchResult = User | Post",
    "",
    "type User {",
    "  id: ID!",
    "}",
  ].join("\n");

  it("keeps scalar and union ranges and fields separate from a later type", () => {
    const result = parser.analyzeFile("schema.graphql", content);
    const scalar = result.definitions!.find((d) => d.name === "DateTime");
    expect(scalar).toMatchObject({ kind: "scalar", lineRange: [1, 1] });
    const union = result.definitions!.find((d) => d.name === "SearchResult");
    expect(union).toMatchObject({ kind: "union", lineRange: [3, 3], fields: [] });
  });
});
