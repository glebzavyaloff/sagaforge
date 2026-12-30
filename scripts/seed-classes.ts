import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { classes } from "../data/classes";
import { CLASS_NAMES_RU } from "../data/localization";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (url !== "https://iupblmnfdyktbjaiolrn.supabase.co") {
    throw new Error("Неверный Supabase URL. Ожидается Frankfurt.");
  }

  if (!key) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY не найден в .env.local");
  }

  const supabase = createClient(url, key);

  const rows = classes.map((c) => ({
    ...c,
    name_ru: CLASS_NAMES_RU[c.name] ?? c.name,
  }));

  console.log("Подготовлено классов:", rows.length);

  const { error } = await supabase
    .from("classes")
    .upsert(rows, { onConflict: "name" });

  if (error) throw error;

  const { data, error: verifyError } = await supabase
    .from("classes")
    .select("name, name_ru, role")
    .order("name");

  if (verifyError) throw verifyError;

  console.log("Классы в базе после загрузки:");
  console.table(data);
  console.log("Всего:", data.length);
}

main().catch((error) => {
  console.error("Ошибка:", error);
  process.exit(1);
});
