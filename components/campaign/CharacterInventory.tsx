"use client";

import { useEffect, useMemo, useState } from "react";
import { DND5E_2014_WEAPON_TEMPLATES } from "@/lib/game-engine/dnd5e2014/equipment-catalog";
import type { CharacterInventoryItem, ConsumableKind, InventoryCategory, InventoryEquipSlot } from "@/lib/game-engine/inventory";
import { DND5E_2014_ARMOR } from "@/lib/game-engine/dnd5e2014/character-calculations";
import { DND5E_2014_SPELLS } from "@/lib/game-engine/dnd5e2014/spell-catalog";
import { DND5E_2014_MERCHANT_CATALOG } from "@/lib/game-engine/dnd5e2014/merchant-catalog";
import type { Ability } from "@/lib/game-engine/creature";

const SPELL_SLOT_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const CATEGORY_LABELS: Record<InventoryCategory, string> = {
  weapon: "Оружие", armor: "Броня", shield: "Щит", consumable: "Расходник", gear: "Снаряжение", treasure: "Ценность",
};
const DAMAGE_TYPES = ["slashing", "piercing", "bludgeoning", "acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder"] as const;

const fieldClass = "w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-parchment";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbility(value: unknown): value is Ability {
  return typeof value === "string" && ["str", "dex", "con", "int", "wis", "cha"].includes(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function numberRecord(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])),
  );
}

export function CharacterInventory({ characterId, characterClass, canGrantLoot }: { characterId: string; characterClass: string; canGrantLoot: boolean }) {
  const [items, setItems] = useState<CharacterInventoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [gold, setGold] = useState(0);
  const [merchantItemId, setMerchantItemId] = useState(DND5E_2014_MERCHANT_CATALOG[0].id);
  const [merchantQuantity, setMerchantQuantity] = useState(1);
  const [merchantBusy, setMerchantBusy] = useState(false);
  const [grantGold, setGrantGold] = useState(0);
  const [grantItemId, setGrantItemId] = useState("");
  const [grantItemQuantity, setGrantItemQuantity] = useState(1);
  const [category, setCategory] = useState<InventoryCategory>("weapon");
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [templateKey, setTemplateKey] = useState(DND5E_2014_WEAPON_TEMPLATES[0].key);
  const [damageDice, setDamageDice] = useState(DND5E_2014_WEAPON_TEMPLATES[0].weapon.damageDice);
  const [damageType, setDamageType] = useState<(typeof DAMAGE_TYPES)[number]>("piercing");
  const [proficient, setProficient] = useState(false);
  const [ability, setAbility] = useState("dex");
  const [equipSlot, setEquipSlot] = useState<InventoryEquipSlot>("main_hand");
  const [armorId, setArmorId] = useState("leather");
  const [armorProficient, setArmorProficient] = useState(false);
  const [potionKind, setPotionKind] = useState<ConsumableKind>("healing_potion");
  const [combatProfile, setCombatProfile] = useState<Record<string, unknown> | null>(null);
  const [spellAbility, setSpellAbility] = useState<Ability>("int");
  const [knownSpellIds, setKnownSpellIds] = useState<string[]>([]);
  const [preparedSpellIds, setPreparedSpellIds] = useState<string[]>([]);
  const [requiresPreparation, setRequiresPreparation] = useState(true);
  const [slotMaximum, setSlotMaximum] = useState<Record<string, number>>({});
  const [slotCurrent, setSlotCurrent] = useState<Record<string, number>>({});
  const [focusItemId, setFocusItemId] = useState("");
  const [spellSaving, setSpellSaving] = useState(false);

  const classSpells = useMemo(() => DND5E_2014_SPELLS.filter((spell) => spell.classes.includes(characterClass.trim().toLowerCase())), [characterClass]);

  const selectedTemplate = useMemo(
    () => DND5E_2014_WEAPON_TEMPLATES.find((entry) => entry.key === templateKey) ?? DND5E_2014_WEAPON_TEMPLATES[0],
    [templateKey],
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`/api/characters/${characterId}/inventory`).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Не удалось загрузить инвентарь");
        return result.data;
      }),
      fetch(`/api/characters/${characterId}/combat-profile`).then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Не удалось загрузить боевой лист");
        return result.data?.profile ?? null;
      }),
    ])
      .then(([inventory, profile]) => {
        if (cancelled) return;
        setItems(inventory?.items ?? []);
        setGold(Number(inventory?.wallet?.gold ?? 0));
        if (profile) {
          setCombatProfile(profile as Record<string, unknown>);
          const profileData = isRecord(profile) ? profile : {};
          const rawSpellcasting = profileData.spellcasting;
          const spellcasting = isRecord(rawSpellcasting) ? rawSpellcasting : {};
          const spellProfile = isRecord(spellcasting.profile) ? spellcasting.profile : {};
          const spellSlots = isRecord(spellcasting.slots) ? spellcasting.slots : {};
          const maximum = numberRecord(spellSlots.maximum);
          setSpellAbility(isAbility(spellProfile.ability) ? spellProfile.ability : "int");
          setKnownSpellIds(stringArray(spellProfile.knownSpellIds));
          setPreparedSpellIds(stringArray(spellProfile.preparedSpellIds));
          setRequiresPreparation(spellProfile.requiresPreparation !== false);
          setSlotMaximum(maximum);
          setSlotCurrent(numberRecord(spellSlots.current ?? maximum));
          setFocusItemId(typeof spellcasting.focusItemId === "string" ? spellcasting.focusItemId : "");
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "Ошибка загрузки инвентаря или боевого листа");
      })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [characterId]);

  function chooseTemplate(key: string) {
    setTemplateKey(key);
    const template = DND5E_2014_WEAPON_TEMPLATES.find((entry) => entry.key === key);
    if (!template) return;
    setName(template.name);
    setDamageDice(template.weapon.damageDice);
    setDamageType(template.weapon.damageType);
    setAbility(template.weapon.ability ?? "str");
  }

  function addItem() {
    const cleanName = name.trim();
    if (!cleanName) { setMessage("Укажи название предмета."); return; }
    const id = crypto.randomUUID();
    if (category === "weapon") {
      const weapon = {
        ...selectedTemplate.weapon,
        id,
        name: cleanName,
        damageDice: damageDice.trim(),
        damageType,
        proficient,
        ability: ability as "str" | "dex" | "con" | "int" | "wis" | "cha",
        hand: equipSlot === "off_hand" ? "off" as const : "main" as const,
      };
      setItems((current) => [...current, { id, name: cleanName, category, quantity, equippedSlot: equipSlot === "off_hand" ? "off_hand" : equipSlot === null ? null : "main_hand", notes: "", weapon }]);
    } else if (category === "armor") {
      setItems((current) => [...current, { id, name: cleanName, category, quantity, equippedSlot: "body", notes: "", armor: { armorId, proficient: armorProficient } }]);
    } else if (category === "shield") {
      setItems((current) => [...current, { id, name: cleanName, category, quantity, equippedSlot: "shield", notes: "" }]);
    } else if (category === "consumable") {
      setItems((current) => [...current, { id, name: cleanName, category, quantity, equippedSlot: "other", notes: "", consumable: { kind: potionKind } }]);
    } else {
      setItems((current) => [...current, { id, name: cleanName, category, quantity, equippedSlot: "other", notes: "" }]);
    }
    setName("");
    setQuantity(1);
    setMessage("Предмет добавлен. Не забудь сохранить инвентарь.");
  }

  function updateItem(id: string, patch: Partial<CharacterInventoryItem>) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  const selectedMerchantItem = DND5E_2014_MERCHANT_CATALOG.find((item) => item.id === merchantItemId) ?? DND5E_2014_MERCHANT_CATALOG[0];

  async function refreshInventory() {
    const response = await fetch(`/api/characters/${characterId}/inventory`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Не удалось обновить инвентарь");
    setItems(result.data.items ?? []);
    setGold(Number(result.data.wallet?.gold ?? 0));
  }

  async function purchaseMerchantItem() {
    setMerchantBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/characters/${characterId}/merchant/purchase`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: merchantItemId, quantity: merchantQuantity }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Покупка не выполнена");
      await refreshInventory();
      setMessage(`Куплено: ${selectedMerchantItem.name} × ${merchantQuantity}. Потрачено ${selectedMerchantItem.priceGold * merchantQuantity} зм.`);
      setMerchantQuantity(1);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Ошибка покупки"); }
    finally { setMerchantBusy(false); }
  }

  async function grantLoot() {
    setMerchantBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/characters/${characterId}/loot/grant`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gold: grantGold, ...(grantItemId ? { itemId: grantItemId, quantity: grantItemQuantity } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Награда не выдана");
      await refreshInventory();
      setMessage(`Награда выдана персонажу${grantGold ? `: ${grantGold} зм.` : "."}`);
      setGrantGold(0); setGrantItemId(""); setGrantItemQuantity(1);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Ошибка выдачи награды"); }
    finally { setMerchantBusy(false); }
  }

  async function saveInventory() {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/characters/${characterId}/inventory`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Не удалось сохранить инвентарь");
      setItems(result.data.items ?? items);
      setMessage("Инвентарь сохранён. Боевой профиль пересчитан с учётом экипировки.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ошибка сохранения инвентаря");
    } finally {
      setSaving(false);
    }
  }

  async function saveSpellcasting() {
    if (!combatProfile) { setMessage("Сначала создай и сохрани боевой лист персонажа."); return; }
    if (preparedSpellIds.some((id) => !knownSpellIds.includes(id))) { setMessage("Подготовленные заклинания должны быть известны персонажу."); return; }
    setSpellSaving(true);
    setMessage("");
    try {
      const spellcasting = {
        profile: { ability: spellAbility, knownSpellIds, preparedSpellIds, requiresPreparation, requiresKnownSpell: true },
        slots: {
          current: Object.fromEntries(SPELL_SLOT_LEVELS.map((level) => [level, slotCurrent[String(level)] ?? slotMaximum[String(level)] ?? 0])),
          maximum: Object.fromEntries(SPELL_SLOT_LEVELS.map((level) => [level, slotMaximum[String(level)] ?? 0])),
        },
        focusItemId: focusItemId || null,
      };
      const response = await fetch(`/api/characters/${characterId}/combat-profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ combatProfile: { ...combatProfile, spellcasting } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Не удалось сохранить заклинания");
      setCombatProfile(result.data.profile as Record<string, unknown>);
      setMessage("Заклинания, подготовка и ячейки сохранены в боевом листе.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Ошибка сохранения заклинаний");
    } finally {
      setSpellSaving(false);
    }
  }

  if (!loaded) return <div className="rounded-lg border border-forge-border p-3 text-sm text-forge-muted">Загрузка инвентаря…</div>;

  return (
    <section className="rounded-lg border border-forge-border bg-forge-bg/60 p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-semibold text-forge-parchment">Инвентарь и экипировка</h3>
          <p className="text-xs text-forge-muted">Предметы привязаны к этому персонажу. Экипировка влияет на боевой профиль: оружие доступно в бою, броня и щит пересчитывают КД.</p>
        </div>
        <span className="text-xs text-forge-muted">{items.length} / 100 предметов</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-forge-gold/40 bg-forge-gold/5 p-3">
        <div><div className="text-xs text-forge-muted">Кошелёк персонажа</div><div className="text-xl font-bold text-forge-gold">{gold.toLocaleString("ru-RU")} зм.</div></div>
        <div className="text-xs text-forge-muted">Покупки списывают золото и добавляют предметы атомарно.</div>
      </div>

      <div className="space-y-3 rounded-md border border-forge-border p-3">
        <div><h4 className="text-sm font-semibold text-forge-parchment">Торговец</h4><p className="text-xs text-forge-muted">Расходники и дорожное снаряжение D&D 5e (2014).</p></div>
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_100px_auto] gap-2 items-end">
          <label className="text-xs text-forge-muted">Товар
            <select className={fieldClass} value={merchantItemId} onChange={(event) => setMerchantItemId(event.target.value)}>
              {DND5E_2014_MERCHANT_CATALOG.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.priceGold} зм. · {item.description}</option>)}
            </select>
          </label>
          <label className="text-xs text-forge-muted">Количество
            <input className={fieldClass} type="number" min={1} max={100} value={merchantQuantity} onChange={(event) => setMerchantQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)))} />
          </label>
          <button type="button" className="rounded-md bg-forge-gold px-4 py-2 text-sm font-semibold text-forge-bg disabled:opacity-50" disabled={merchantBusy || saving || merchantQuantity * selectedMerchantItem.priceGold > gold} onClick={() => void purchaseMerchantItem()}>{merchantBusy ? "Обработка…" : `Купить · ${selectedMerchantItem.priceGold * merchantQuantity} зм.`}</button>
        </div>
      </div>

      {canGrantLoot && <div className="space-y-3 rounded-md border border-forge-gold/30 p-3">
        <div><h4 className="text-sm font-semibold text-forge-parchment">Награда от мастера</h4><p className="text-xs text-forge-muted">Выдай персонажу золото и/или предмет из каталога. Это подходит для наград за задания и добычи.</p></div>
        <div className="grid grid-cols-1 sm:grid-cols-[100px_minmax(0,1fr)_100px_auto] gap-2 items-end">
          <label className="text-xs text-forge-muted">Золото
            <input className={fieldClass} type="number" min={0} max={1000000} value={grantGold} onChange={(event) => setGrantGold(Math.max(0, Math.min(1000000, Number(event.target.value) || 0)))} />
          </label>
          <label className="text-xs text-forge-muted">Предмет (необязательно)
            <select className={fieldClass} value={grantItemId} onChange={(event) => setGrantItemId(event.target.value)}><option value="">Только золото</option>{DND5E_2014_MERCHANT_CATALOG.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>
          <label className="text-xs text-forge-muted">Количество
            <input className={fieldClass} type="number" min={1} max={100} value={grantItemQuantity} onChange={(event) => setGrantItemQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)))} disabled={!grantItemId} />
          </label>
          <button type="button" className="rounded-md border border-forge-gold/50 px-3 py-2 text-sm text-forge-gold disabled:opacity-50" disabled={merchantBusy || saving || (grantGold === 0 && !grantItemId)} onClick={() => void grantLoot()}>Выдать</button>
        </div>
      </div>}

      {items.length > 0 ? (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_110px_150px_auto] gap-2 rounded-md border border-forge-border p-3">
              <div className="min-w-0">
                <div className="font-medium text-sm text-forge-parchment">{item.name}</div>
                <div className="text-xs text-forge-muted">
                  {CATEGORY_LABELS[item.category]}{item.weapon ? ` · ${item.weapon.damageDice} ${item.weapon.damageType}` : ""}
                  {item.weapon && !item.weapon.proficient ? " · нет владения" : ""}
                  {item.consumable ? ` · ${({ healing_potion: "Зелье лечения", greater_healing_potion: "Большое зелье лечения", superior_healing_potion: "Превосходное зелье лечения", supreme_healing_potion: "Высшее зелье лечения", resurrection_scroll: "Свиток воскрешения" } as const)[item.consumable.kind]}` : ""}
                </div>
              </div>
              <label className="text-xs text-forge-muted">Количество
                <input className={fieldClass} type="number" min={1} max={100000} value={item.quantity} onChange={(event) => updateItem(item.id, { quantity: Math.max(1, Number(event.target.value) || 1) })} />
              </label>
              <label className="text-xs text-forge-muted">Экипировка
                <select className={fieldClass} value={item.equippedSlot ?? "other"} onChange={(event) => updateItem(item.id, { equippedSlot: event.target.value === "none" ? null : event.target.value as InventoryEquipSlot })}>
                  {item.category === "weapon" ? <>
                    <option value="none">Не экипировано</option><option value="main_hand">Основная рука</option><option value="off_hand">Вторая рука</option>
                  </> : item.category === "armor" ? <><option value="other">Не надето</option><option value="body">Надеть</option></> : item.category === "shield" ? <><option value="other">Не надет</option><option value="shield">Надеть</option></> : <option value="other">В инвентаре</option>}
                </select>
              </label>
              <button type="button" className="self-end rounded-md border border-forge-border px-3 py-2 text-xs text-red-300 hover:bg-red-950/30" onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}>Удалить</button>
            </div>
          ))}
        </div>
      ) : <p className="text-sm text-forge-muted">Инвентарь пока пуст. Добавь предметы вручную.</p>}

      <div className="border-t border-forge-border pt-4 space-y-3">
        <h4 className="text-sm font-semibold text-forge-parchment">Добавить предмет вручную</h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label className="text-xs text-forge-muted">Категория
            <select className={fieldClass} value={category} onChange={(event) => setCategory(event.target.value as InventoryCategory)}>
              {Object.entries(CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs text-forge-muted sm:col-span-2">Название
            <input className={fieldClass} value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Серебряный кинжал" maxLength={100} />
          </label>
        </div>
        {category === "armor" && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-xs text-forge-muted">Тип доспеха
            <select className={fieldClass} value={armorId} onChange={(event) => setArmorId(event.target.value)}>{DND5E_2014_ARMOR.filter((armor) => armor.id !== "unarmored").map((armor) => <option key={armor.id} value={armor.id}>{armor.name} · КД {armor.baseAC}{armor.dexterityCap === null ? " + ЛОВ" : ` + ЛОВ до ${armor.dexterityCap}`}</option>)}</select>
          </label>
          <label className="flex items-center gap-2 rounded-md border border-forge-border p-2 text-xs text-forge-muted"><input type="checkbox" checked={armorProficient} onChange={(event) => setArmorProficient(event.target.checked)} /> Есть владение этим доспехом</label>
        </div>}
        {category === "consumable" && <label className="block max-w-sm text-xs text-forge-muted">Тип расходника
          <select className={fieldClass} value={potionKind} onChange={(event) => setPotionKind(event.target.value as ConsumableKind)}>
            <option value="healing_potion">Зелье лечения · 2к4+2</option>
            <option value="greater_healing_potion">Большое зелье лечения · 4к4+4</option>
            <option value="superior_healing_potion">Превосходное зелье лечения · 8к4+8</option>
            <option value="supreme_healing_potion">Высшее зелье лечения · 10к4+20</option>
            <option value="resurrection_scroll">Свиток воскрешения</option>
          </select>
        </label>}
        {category === "weapon" && <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-xs text-forge-muted">Шаблон оружия
              <select className={fieldClass} value={templateKey} onChange={(event) => chooseTemplate(event.target.value)}>
                {DND5E_2014_WEAPON_TEMPLATES.map((template) => <option key={template.key} value={template.key}>{template.name}</option>)}
              </select>
            </label>
            <label className="text-xs text-forge-muted">Кости урона
              <input className={fieldClass} value={damageDice} onChange={(event) => setDamageDice(event.target.value)} placeholder="1d8" />
            </label>
            <label className="text-xs text-forge-muted">Тип урона
              <select className={fieldClass} value={damageType} onChange={(event) => setDamageType(event.target.value as (typeof DAMAGE_TYPES)[number])}>
                {DAMAGE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
            <label className="text-xs text-forge-muted">Характеристика атаки
              <select className={fieldClass} value={ability} onChange={(event) => setAbility(event.target.value)}>
                <option value="str">Сила</option><option value="dex">Ловкость</option><option value="int">Интеллект</option><option value="wis">Мудрость</option><option value="cha">Харизма</option>
              </select>
            </label>
            <label className="text-xs text-forge-muted">Слот
              <select className={fieldClass} value={equipSlot ?? "none"} onChange={(event) => setEquipSlot(event.target.value === "none" ? null : event.target.value as InventoryEquipSlot)}>
                <option value="main_hand">Основная рука</option><option value="off_hand">Вторая рука</option><option value="none">Не экипировать</option>
              </select>
            </label>
            <label className="flex items-center gap-2 rounded-md border border-forge-border p-2 text-xs text-forge-muted">
              <input type="checkbox" checked={proficient} onChange={(event) => setProficient(event.target.checked)} /> Есть владение этим оружием
            </label>
          </div>
        </>}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-forge-muted">Количество
            <input className={`${fieldClass} w-28`} type="number" min={1} max={100000} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))} />
          </label>
          <button type="button" className="rounded-md border border-forge-gold/50 px-4 py-2 text-sm text-forge-gold hover:bg-forge-gold/10" onClick={addItem}>Добавить предмет</button>
          <button type="button" disabled={saving || merchantBusy} className="rounded-md bg-forge-gold px-4 py-2 text-sm font-semibold text-forge-bg disabled:opacity-50" onClick={saveInventory}>{saving ? "Сохранение…" : "Сохранить инвентарь"}</button>
        </div>
      </div>
      <div className="border-t border-forge-border pt-4 space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-forge-parchment">Заклинания D&D 5e (2014)</h4>
          <p className="text-xs text-forge-muted">Выбери известные и подготовленные заклинания. Ячейки задаются вручную; при добавлении персонажа в новую сессию они восстанавливаются до максимума.</p>
        </div>
        {!combatProfile ? <p className="text-xs text-forge-muted">Сначала настрой боевой лист персонажа — после этого здесь появится настройка заклинаний.</p> : <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="text-xs text-forge-muted">Характеристика колдовства
              <select className={fieldClass} value={spellAbility} onChange={(event) => setSpellAbility(event.target.value as Ability)}>
                <option value="int">Интеллект</option><option value="wis">Мудрость</option><option value="cha">Харизма</option>
              </select>
            </label>
            <label className="text-xs text-forge-muted">Фокус колдовства
              <select className={fieldClass} value={focusItemId} onChange={(event) => setFocusItemId(event.target.value)}>
                <option value="">Не выбран</option>
                {items.filter((item) => item.category === "gear" && item.equippedSlot === "focus").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 rounded-md border border-forge-border p-2 text-xs text-forge-muted"><input type="checkbox" checked={requiresPreparation} onChange={(event) => setRequiresPreparation(event.target.checked)} /> Требуется подготовка заклинаний</label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-xs text-forge-muted">Известные заклинания
              <select multiple size={9} className={`${fieldClass} min-h-48`} value={knownSpellIds} onChange={(event) => {
                const next = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
                setKnownSpellIds(next);
                setPreparedSpellIds((current) => current.filter((id) => next.includes(id)));
              }}>
                {classSpells.map((spell) => <option key={spell.id} value={spell.id}>Ур. {spell.level} · {spell.name}</option>)}
              </select>
            </label>
            <label className="text-xs text-forge-muted">Подготовленные заклинания
              <select multiple size={9} className={`${fieldClass} min-h-48`} value={preparedSpellIds} onChange={(event) => setPreparedSpellIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}>
                {classSpells.filter((spell) => knownSpellIds.includes(spell.id)).map((spell) => <option key={spell.id} value={spell.id}>Ур. {spell.level} · {spell.name}</option>)}
              </select>
            </label>
          </div>
          <div className="rounded-md border border-forge-border p-3">
            <div className="mb-2 text-xs font-semibold text-forge-parchment">Ячейки заклинаний</div>
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
              {SPELL_SLOT_LEVELS.map((level) => <div key={level} className="space-y-1">
                <div className="text-[10px] text-forge-muted">Ур. {level}</div>
                <label className="block text-[10px] text-forge-muted">Макс.
                  <input className={fieldClass} type="number" min={0} max={20} value={slotMaximum[String(level)] ?? 0} onChange={(event) => {
                    const maximum = Math.max(0, Math.min(20, Number(event.target.value) || 0));
                    setSlotMaximum((current) => ({ ...current, [level]: maximum }));
                    setSlotCurrent((current) => ({ ...current, [level]: Math.min(current[String(level)] ?? maximum, maximum) }));
                  }} />
                </label>
                <label className="block text-[10px] text-forge-muted">Сейчас
                  <input className={fieldClass} type="number" min={0} max={slotMaximum[String(level)] ?? 0} value={slotCurrent[String(level)] ?? slotMaximum[String(level)] ?? 0} onChange={(event) => setSlotCurrent((current) => ({ ...current, [level]: Math.max(0, Math.min(slotMaximum[String(level)] ?? 0, Number(event.target.value) || 0)) }))} />
                </label>
              </div>)}
            </div>
          </div>
          <button type="button" disabled={spellSaving} className="rounded-md bg-forge-gold px-4 py-2 text-sm font-semibold text-forge-bg disabled:opacity-50" onClick={saveSpellcasting}>{spellSaving ? "Сохранение…" : "Сохранить заклинания"}</button>
        </>}
      </div>
      {message && <p className="text-xs text-forge-muted" role="status">{message}</p>}
    </section>
  );
}
