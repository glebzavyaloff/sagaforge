import { NextRequest, NextResponse } from "next/server";
import { loadGeneratorData } from "@/lib/generator/data";
import { generateCharacter } from "@/lib/generator/character";
import { mulberry32 } from "@/lib/generator/random";
import type { GeneratorInput, Tone } from "@/types/generator";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { tone?: Tone };
    const tone: Tone = body.tone ?? "dark_fantasy";
    const data = await loadGeneratorData();
    
    const seed = Date.now();
    const rng = mulberry32(seed);
    
    const input = {
      system: "dnd5e",
      level: 3,
      tone,
      party_size: 1,
      world: "custom",
      constraints: {},
      duration: "mini_campaign" as const,
    };

    const ctx = {
      rng,
      existingClassIds: new Set<string>(),
      existingNames: new Set<string>(),
    };

    const character = generateCharacter(input satisfies GeneratorInput, data, ctx);
    
    return NextResponse.json({ character });
  } catch (e) {
    return NextResponse.json({ error: "Ошибка генерации" }, { status: 500 });
  }
}
