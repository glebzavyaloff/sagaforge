import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { backgrounds } from "../data/backgrounds";
import { BACKGROUND_NAMES_RU } from "../data/localization";
import { traits } from "../data/traits";
import { secrets } from "../data/secrets";
import { hookTemplates } from "../data/hookTemplates";
import { toneWeights } from "../data/toneWeights";

const EXPECTED_URL = "https://iupblmnfdyktbjaiolrn.supabase.co";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (url !== EXPECTED_URL) {
    throw new Error("ОШИБКА: подключение не к Frankfurt. Загрузка отменена.");
  }

  if (!key) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY отсутствует в .env.local");
  }

  const supabase = createClient(url, key);

  console.log("Подключение подтверждено: Frankfurt.");

  const [b, t, s, h, c, r] = await Promise.all([
    supabase.from("backgrounds").select("name"),
    supabase.from("traits").select("type, name"),
    supabase.from("secrets").select("text"),
    supabase.from("hook_templates").select("template"),
    supabase.from("classes").select("id, name"),
    supabase.from("races").select("id, name"),
  ]);

  for (const result of [b, t, s, h, c, r]) {
    if (result.error) throw result.error;
  }

  const existingBackgrounds = new Set((b.data ?? []).map(x => x.name));
  const existingTraits = new Set((t.data ?? []).map(x => `${x.type}|${x.name}`));
  const existingSecrets = new Set((s.data ?? []).map(x => x.text));
  const existingHooks = new Set((h.data ?? []).map(x => x.template));

  const backgroundRows = backgrounds
    .filter(x => !existingBackgrounds.has(x.name))
    .map(x => ({
      ...x,
      name_ru: BACKGROUND_NAMES_RU[x.name] ?? x.name,
    }));

  const traitRows = traits
    .filter(x => !existingTraits.has(`${x.type}|${x.name}`))
    .map(x => ({
      type: x.type,
      name: x.name,
      tags: x.tags,
      description: x.description ?? null,
    }));

  const secretRows = secrets
    .filter(x => !existingSecrets.has(x.text))
    .map(x => ({
      text: x.text,
      tags: x.tags,
    }));

  const hookRows = hookTemplates
    .filter(x => !existingHooks.has(x.template))
    .map(x => ({
      template: x.template,
      type: x.type,
      tags: x.tags,
    }));

  const classMap = new Map((c.data ?? []).map(x => [x.name, x.id]));
  const raceMap = new Map((r.data ?? []).map(x => [x.name, x.id]));

  const existingWeightsResult = await supabase
    .from("tone_weights")
    .select("tone, entity_type, entity_id");

  if (existingWeightsResult.error) throw existingWeightsResult.error;

  const existingWeights = new Set(
    (existingWeightsResult.data ?? []).map(
      x => `${x.tone}|${x.entity_type}|${x.entity_id}`
    )
  );

  const weightRows = toneWeights.map(x => {
    const entityId = x.entity_type === "class"
      ? classMap.get(x.entity_name)
      : x.entity_type === "race"
        ? raceMap.get(x.entity_name)
        : undefined;

    if (!entityId) {
      throw new Error(
        `Не найдена сущность для весового коэффициента: ${x.entity_type} ${x.entity_name}`
      );
    }

    return {
      tone: x.tone,
      entity_type: x.entity_type,
      entity_id: entityId,
      weight: x.weight,
    };
  }).filter(x =>
    !existingWeights.has(`${x.tone}|${x.entity_type}|${x.entity_id}`)
  );

  async function insertRows(table: string, rows: object[]) {
    if (rows.length === 0) {
      console.log(`${table}: новых записей нет`);
      return;
    }

    const { error } = await supabase.from(table).insert(rows);
    if (error) throw new Error(`${table}: ${error.message}`);

    console.log(`${table}: добавлено ${rows.length}`);
  }

  console.log("Подготовлено к загрузке:");
  console.log("Предыстории:", backgroundRows.length);
  console.log("Черты:", traitRows.length);
  console.log("Секреты:", secretRows.length);
  console.log("Шаблоны:", hookRows.length);
  console.log("Весовые коэффициенты:", weightRows.length);

  await insertRows("backgrounds", backgroundRows);
  await insertRows("traits", traitRows);
  await insertRows("secrets", secretRows);
  await insertRows("hook_templates", hookRows);
  await insertRows("tone_weights", weightRows);

  console.log("Загрузка каталогов завершена.");
}

main().catch(error => {
  console.error("ОШИБКА ЗАГРУЗКИ:", error);
  process.exit(1);
});
