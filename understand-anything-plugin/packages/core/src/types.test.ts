import { expectTypeOf, it } from "vitest";
import type {
  AnalyzerPlugin,
  GraphEdge,
  GraphNode,
  ReferenceResolution,
  ServiceInfo,
  StructuralAnalysis,
} from "./types.js";

type CodeAnalysis = { functions: []; classes: []; imports: []; exports: [] };

it("accepts graph objects without optional metadata", () => {
  expectTypeOf<{
    id: string; type: "class"; name: string; summary: string; tags: []; complexity: "simple";
  }>().toMatchTypeOf<GraphNode>();
  expectTypeOf<{
    source: string; target: string; type: "calls"; direction: "forward"; weight: number;
  }>().toMatchTypeOf<GraphEdge>();
  expectTypeOf<{ name: string; ports: number[] }>().toMatchTypeOf<ServiceInfo>();
});

it("accepts code-only analyzers without optional plugin extensions", () => {
  expectTypeOf<CodeAnalysis>().toMatchTypeOf<StructuralAnalysis>();
  expectTypeOf<{
    name: string;
    languages: string[];
    analyzeFile(): CodeAnalysis;
  }>().toMatchTypeOf<AnalyzerPlugin>();
  expectTypeOf<AnalyzerPlugin['extractReferences']>().toEqualTypeOf<
    ((filePath: string, content: string) => ReferenceResolution[]) | undefined
  >();
});
