import { config } from "dotenv";
config({ path: ".env.local" });

import { createServerClient } from "../lib/supabase/server";

async function main() {
  const supabase = createServerClient();

  const { data, error } = await supabase
    .from("classes")
    .select("id, name, name_ru, role");

  if (error) {
    console.error("Ошибка Supabase:", error.message);
    process.exit(1);
  }

  console.log("Количество классов:", data?.length ?? 0);
  console.table(data);
}

main().catch(console.error);
