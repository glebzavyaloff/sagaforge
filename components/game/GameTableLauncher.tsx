"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_GAME_MAP_DIMENSION, MIN_GAME_MAP_DIMENSION } from "@/lib/game-engine/map-dimensions";
import { validateTarget } from "@/lib/game-engine/targeting";
import { isCombatantHostile, isCombatantTargetable, getCombatantSide } from "@/lib/game-engine/combatant-status";
import { DND5E_2014_SPELLS } from "@/lib/game-engine/dnd5e2014/spell-catalog";
import { GameMasterChat } from "@/components/game/GameMasterChat";

type SessionSummary = {
  id: string; title: string; status: string; mode: string; map_width: number;
  map_height: number; current_round: number; state_version: number; created_at: string;
};
type Combatant = {
  id: string; name: string; character_id: string | null; entity_type: "player" | "monster" | "npc";
  position_x: number; position_y: number; initiative: number | null;
  initiative_order: number | null; conditions?: string[]; resources?: Record<string, unknown>;
  stat_block: { hitPoints: number; maxHitPoints: number; temporaryHitPoints?: number; conditions?: string[]; armorClass: number; speed: number; weapons?: { id: string; name: string; damageDice: string; hand?: "main" | "off"; weaponType?: "melee" | "ranged"; light?: boolean; reachFeet?: number; rangeFeet?: number; normalRangeFeet?: number; longRangeFeet?: number }[] };
};
function getCombatantTokenClass(combatant: Combatant): string {
  const deathStatus = (combatant.resources?.death_saves as { status?: unknown } | undefined)?.status;
  if (combatant.entity_type === "player" && deathStatus === "dead") return "border-stone-500/70 bg-stone-900 text-stone-400";
  if (combatant.entity_type === "player") return "border-sky-300/70 bg-sky-950 text-sky-100";
  if (combatant.stat_block.hitPoints <= 0) return "border-stone-500/70 bg-stone-900 text-stone-400";
  if (combatant.entity_type === "npc" && combatant.resources?.combat_side === "ally") return "border-emerald-300/70 bg-emerald-950 text-emerald-100";
  if (combatant.entity_type === "npc" && combatant.resources?.combat_side === "neutral") return "border-amber-300/70 bg-amber-950 text-amber-100";
  return "border-red-300/70 bg-red-950 text-red-100";
}

function getCombatantTokenGlyph(combatant: Combatant): string {
  const deathStatus = (combatant.resources?.death_saves as { status?: unknown } | undefined)?.status;
  if (combatant.entity_type === "player" && deathStatus === "dead") return "†";
  if (combatant.entity_type === "player") return "◆";
  if (combatant.stat_block.hitPoints <= 0) return "†";
  if (combatant.entity_type === "npc" && combatant.resources?.combat_side === "ally") return "✚";
  if (combatant.entity_type === "npc" && combatant.resources?.combat_side === "neutral") return "○";
  return "✦";
}

function getCombatantSideLabel(combatant: Combatant): string | null {
  if (combatant.entity_type === "monster") return "Враг";
  if (combatant.entity_type !== "npc") return null;
  if (combatant.resources?.combat_side === "enemy") return "Враг";
  if (combatant.resources?.combat_side === "ally") return "Союзник";
  return "Нейтрал";
}

type GameState = {
  session: SessionSummary & { active_combatant_id?: string | null; current_turn_index?: number; map_terrain?: Record<string, string> };
  combatants: Combatant[];
  recentEvents: { id: string; event_type: string; payload: Record<string, unknown>; created_at: string }[];
};

type AttackDisplay = {
  attackerName: string;
  targetName: string;
  weaponName: string;
  d20Rolls: number[];
  naturalRoll: number;
  attackTotal: number;
  targetArmorClass: number;
  hit: boolean;
  critical: boolean;
  damage?: { notation: string; rolls: number[]; modifier: number; total: number };
  damageApplied: number;
  targetHitPoints: number;
  modifierReasons: string[];
  advantageMode: string;
  distanceFeet: number;
};

type CombatPotion = { id: string; name: string; quantity: number; category: string; consumable?: { kind: string } };

type SpellCastResponse = {
  data: {
    spell: { id: string; name: string; level: number; castingTime: string };
    cast: import("@/lib/game-engine/spellcasting").CastSpellResult;
    concentrationChecks: NonNullable<
      import("@/lib/game-engine/spell-session").SpellSessionResult["concentrationChecks"]
    >;
    combatEnd?: unknown;
    state_version: number;
  };
};
type OpportunityAttackDisplay = {
  attacker: string;
  weapon: string;
  targetName: string;
  d20Rolls: number[];
  naturalRoll: number;
  attackTotal: number;
  targetArmorClass: number;
  hit: boolean;
  critical: boolean;
  damage?: { notation: string; rolls: number[]; modifier: number; total: number } | null;
  damageApplied: number;
  targetHitPoints: number;
  distanceFeet: number;
};

const panel = "rounded-xl border border-[#493923] bg-[#17130f]/95 shadow-[0_12px_40px_rgba(0,0,0,.35)]";
const goldButton = "rounded-lg border border-[#9d782a] bg-gradient-to-b from-[#76551d] to-[#3b2b15] px-3 py-2 text-sm font-semibold text-[#f4dfaa] transition hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-40";
const quietButton = "rounded-lg border border-[#514333] bg-[#211b15] px-3 py-2 text-sm text-[#d8c8a8] transition hover:border-[#9d782a] hover:bg-[#2b2319] disabled:opacity-40";
const conditionOptions = [
  ["blinded", "Ослеплён"], ["charmed", "Очарован"], ["deafened", "Оглох"],
  ["exhaustion", "Истощение"], ["frightened", "Испуган"], ["grappled", "Схвачен"],
  ["incapacitated", "Недееспособен"], ["invisible", "Невидим"], ["paralyzed", "Парализован"],
  ["petrified", "Окаменел"], ["poisoned", "Отравлен"], ["prone", "Сбит с ног"],
  ["restrained", "Опутан"], ["stunned", "Ошеломлён"], ["unconscious", "Без сознания"],
] as const;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Ошибка запроса (${response.status})`);
  return body as T;
}

export function GameTableLauncher({ campaignCode, viewerRole, viewerCharacterId, campaignCharacters = [] }: { campaignCode: string; viewerRole: "master" | "player"; viewerCharacterId: string | null; campaignCharacters?: { id: string; name: string }[] }) {
  const isMaster = viewerRole === "master";
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [game, setGame] = useState<GameState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [npcTurnsRunning, setNpcTurnsRunning] = useState(false);
  const npcRunLockRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newTitle, setNewTitle] = useState("Новая игровая сессия");
  const [newMapWidth, setNewMapWidth] = useState(20);
  const [newMapHeight, setNewMapHeight] = useState(20);
  const [combatantName, setCombatantName] = useState("Гоблин-разведчик");
  const [combatantKind, setCombatantKind] = useState<"monster" | "npc">("monster");
  const [npcCombatSide, setNpcCombatSide] = useState<"enemy" | "ally" | "neutral">("neutral");
  const [characterId, setCharacterId] = useState("");
  const [placementMode, setPlacementMode] = useState<null | { kind: "npc" } | { kind: "character"; characterId: string }>(null);
  const [attackWeaponId, setAttackWeaponId] = useState("");
  const [attackTargetId, setAttackTargetId] = useState("");
  const [offhandWeaponId, setOffhandWeaponId] = useState("");
  const [spellId, setSpellId] = useState("");
  const [spellTargetIds, setSpellTargetIds] = useState<string[]>([]);
  const [spellSlotLevel, setSpellSlotLevel] = useState("0");
  const [lastSpellResult, setLastSpellResult] = useState<SpellCastResponse["data"] | null>(null);
  const [activePotions, setActivePotions] = useState<CombatPotion[]>([]);
  const [potionItemId, setPotionItemId] = useState("");
  const [resurrectionTargetId, setResurrectionTargetId] = useState("");
  const [potionTargetId, setPotionTargetId] = useState("");
  const [editHitPoints, setEditHitPoints] = useState("0");
  const [editTemporaryHitPoints, setEditTemporaryHitPoints] = useState("0");
  const [editConditions, setEditConditions] = useState<string[]>([]);
  const [lastEditSyncKey, setLastEditSyncKey] = useState<string | null>(null);
  const [lastAttack, setLastAttack] = useState<AttackDisplay | null>(null);
  const [lastOpportunityAttacks, setLastOpportunityAttacks] = useState<OpportunityAttackDisplay[]>([]);

  const selected = game?.combatants.find((item) => item.id === selectedId) ?? null;
  const selectedConditions = selected?.stat_block.conditions ?? selected?.conditions ?? [];
  const selectedConditionKey = selectedConditions.join("|");
  const active = game?.combatants.find((item) => item.id === game.session.active_combatant_id) ?? null;
  const activeWeapons = active?.stat_block.weapons ?? [];
  const mainHandWeapons = activeWeapons.filter((weapon) => weapon.hand !== "off");
  const offhandWeapons = activeWeapons.filter((weapon) => weapon.hand === "off");
  const effectiveAttackWeaponId = mainHandWeapons.some((weapon) => weapon.id === attackWeaponId)
    ? attackWeaponId
    : mainHandWeapons[0]?.id ?? "";
  const effectiveOffhandWeaponId = offhandWeapons.some((weapon) => weapon.id === offhandWeaponId)
    ? offhandWeaponId
    : offhandWeapons[0]?.id ?? "";
  const effectiveAttackWeapon = mainHandWeapons.find((weapon) => weapon.id === effectiveAttackWeaponId) ?? null;
  const attackTargets = (() => {
    if (!game || !active || !effectiveAttackWeapon || game.session.mode !== "combat") return [];
    const reach = effectiveAttackWeapon.reachFeet ?? 5;
    const maximumRange = effectiveAttackWeapon.longRangeFeet ?? effectiveAttackWeapon.rangeFeet ?? reach;
    const map = {
      width: game.session.map_width,
      height: game.session.map_height,
      terrain: (game.session.map_terrain ?? {}) as Record<string, "normal" | "difficult" | "blocked">,
    };
    return game.combatants.filter((candidate) => {
      if (candidate.id === active.id) return false;
      // Defeated monsters/NPCs remain visible as corpses, but are never valid targets.
      if (!isCombatantTargetable({ entityType: candidate.entity_type, hitPoints: candidate.stat_block.hitPoints, deathStatus: (candidate.resources?.death_saves as { status?: unknown } | undefined)?.status })) return false;
      // Players may target monsters and NPCs explicitly marked as hostile.
      if (!isMaster && !isCombatantHostile({ entityType: candidate.entity_type, hitPoints: candidate.stat_block.hitPoints, combatSide: candidate.resources?.combat_side })) return false;
      return validateTarget(
        map,
        { x: active.position_x, y: active.position_y },
        { x: candidate.position_x, y: candidate.position_y },
        maximumRange,
      ).legal;
    });
  })();
  const effectiveAttackTarget = attackTargets.find((candidate) => candidate.id === attackTargetId) ?? attackTargets[0] ?? null;
  const activeSpellcasting = active?.resources?.spellcasting as { ability?: string; knownSpellIds?: string[]; preparedSpellIds?: string[]; requiresPreparation?: boolean } | undefined;
  const activeSpellSlots = active?.resources?.spell_slots as { current?: Record<string, number>; maximum?: Record<string, number> } | undefined;
  const usableSpells = DND5E_2014_SPELLS.filter((spell) => {
    if (!activeSpellcasting) return false;
    if (!(activeSpellcasting.knownSpellIds ?? []).includes(spell.id)) return false;
    if (activeSpellcasting.requiresPreparation !== false && !(activeSpellcasting.preparedSpellIds ?? []).includes(spell.id)) return false;
    return true;
  });
  const effectiveSpellId = usableSpells.some((spell) => spell.id === spellId) ? spellId : usableSpells[0]?.id ?? "";
  const selectedSpell = DND5E_2014_SPELLS.find((spell) => spell.id === effectiveSpellId) ?? null;
  const effectiveSpellSlotLevel = selectedSpell?.level === 0 ? 0 : Math.max(selectedSpell?.level ?? 1, Number(spellSlotLevel) || 0);
  const spellTargets = (() => {
    if (!game || !active || !selectedSpell) return [];
    const map = { width: game.session.map_width, height: game.session.map_height, terrain: (game.session.map_terrain ?? {}) as Record<string, "normal" | "difficult" | "blocked"> };
    const healingOnly = selectedSpell.effects.length > 0 && selectedSpell.effects.every((effect) => effect.kind === "healing");
    return game.combatants.filter((candidate) => {
      if (candidate.id === active.id && !healingOnly) return false;
      if (!isCombatantTargetable({ entityType: candidate.entity_type, hitPoints: candidate.stat_block.hitPoints, deathStatus: (candidate.resources?.death_saves as { status?: unknown } | undefined)?.status })) return false;
      if (!isMaster) {
        const candidateSide = getCombatantSide({ entityType: candidate.entity_type, combatSide: candidate.resources?.combat_side });
        const casterSide = getCombatantSide({ entityType: active.entity_type, combatSide: active.resources?.combat_side });
        if (healingOnly ? candidateSide !== casterSide : candidateSide === casterSide || candidateSide === "neutral") return false;
      }
      return validateTarget(map, { x: active.position_x, y: active.position_y }, { x: candidate.position_x, y: candidate.position_y }, selectedSpell.rangeFeet).legal;
    });
  })();
  const effectiveSpellTargets = spellTargets.filter((candidate) => spellTargetIds.includes(candidate.id)).slice(0, selectedSpell?.maxTargets ?? 1);
  if (effectiveSpellTargets.length === 0 && spellTargets[0]) effectiveSpellTargets.push(spellTargets[0]);
  const selectedConsumable = activePotions.find((item) => item.id === potionItemId) ?? null;
  const potionTargets = (() => {
    if (!game || !active) return [];
    const map = { width: game.session.map_width, height: game.session.map_height, terrain: (game.session.map_terrain ?? {}) as Record<string, "normal" | "difficult" | "blocked"> };
    return game.combatants.filter((candidate) => {
      if (!isCombatantTargetable({ entityType: candidate.entity_type, hitPoints: candidate.stat_block.hitPoints, deathStatus: (candidate.resources?.death_saves as { status?: unknown } | undefined)?.status })) return false;
      if (!isMaster && getCombatantSide({ entityType: candidate.entity_type, combatSide: candidate.resources?.combat_side }) !== getCombatantSide({ entityType: active.entity_type, combatSide: active.resources?.combat_side })) return false;
      return validateTarget(map, { x: active.position_x, y: active.position_y }, { x: candidate.position_x, y: candidate.position_y }, 5).legal;
    });
  })();
  const effectivePotionTarget = potionTargets.find((target) => target.id === potionTargetId) ?? potionTargets.find((target) => target.id === active?.id) ?? potionTargets[0] ?? null;
  const deadPlayerTargets = (game?.combatants ?? []).filter((item) => item.entity_type === "player"
    && Number(item.stat_block.hitPoints) === 0
    && (item.resources?.death_saves as { status?: string } | undefined)?.status === "dead");
  const effectiveResurrectionTarget = deadPlayerTargets.find((item) => item.id === resurrectionTargetId) ?? deadPlayerTargets[0] ?? null;

  const editSyncKey = selected
    ? JSON.stringify([selected.id, selected.stat_block.hitPoints, selected.stat_block.temporaryHitPoints ?? 0, selectedConditionKey])
    : "none";

  if (editSyncKey !== lastEditSyncKey) {
    setLastEditSyncKey(editSyncKey);
    setEditHitPoints(selected ? String(selected.stat_block.hitPoints) : "0");
    setEditTemporaryHitPoints(selected ? String(selected.stat_block.temporaryHitPoints ?? 0) : "0");
    setEditConditions(selected ? selectedConditions : []);
  }



  const canEndActiveTurn = isMaster || Boolean(active && active.entity_type === "player" && viewerCharacterId && active.character_id === viewerCharacterId);
  const activeDeathSaves = active?.resources?.death_saves as { successes?: number; failures?: number; status?: string } | undefined;
  const activeTurnKey = active && game ? `${game.session.current_round ?? 1}:${game.session.current_turn_index ?? 0}:${active.id}` : "";
  const canRollDeathSave = Boolean(game?.session.mode === "combat" && canEndActiveTurn
    && active?.entity_type === "player" && active.stat_block.hitPoints === 0
    && activeDeathSaves?.status !== "stable" && activeDeathSaves?.status !== "dead"
    && active?.resources?.death_save_turn_key !== activeTurnKey);
  const activeAttacksUsed = active?.resources?.attack_turn_key === activeTurnKey
    ? Number(active.resources?.attacks_used ?? 0) : 0;
  const activeIncapacitated = Boolean(active?.stat_block.conditions?.some((condition) =>
    ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(condition)));
  const canUseAction = Boolean(canEndActiveTurn && active && active.stat_block.hitPoints > 0
    && !activeIncapacitated && active.resources?.action_used !== true && activeAttacksUsed === 0);
  const canUseCunningAction = Boolean(canEndActiveTurn && active?.entity_type === "player"
    && String(active.resources?.character_class ?? "").toLowerCase() === "rogue"
    && Number(active.resources?.character_level ?? 0) >= 2
    && active.stat_block.hitPoints > 0 && !activeIncapacitated && active.resources?.bonus_action_used !== true);
  const canMoveSelected = isMaster || Boolean(selected && selected.entity_type === "player" && viewerCharacterId && selected.character_id === viewerCharacterId && (game?.session.mode !== "combat" || active?.id === selected.id));
  const sortedCombatants = useMemo(() => [...(game?.combatants ?? [])].sort((a, b) => {
    const ai = a.initiative_order ?? 9999; const bi = b.initiative_order ?? 9999;
    return ai - bi;
  }), [game?.combatants]);
  const combatantsByPosition = useMemo(() => {
    const occupied = new Map<string, Combatant>();
    for (const combatant of game?.combatants ?? []) {
      occupied.set(`${combatant.position_x},${combatant.position_y}`, combatant);
    }
    return occupied;
  }, [game?.combatants]);
  const mapDimensionsAreValid = Number.isSafeInteger(newMapWidth) && Number.isSafeInteger(newMapHeight) &&
    newMapWidth >= MIN_GAME_MAP_DIMENSION && newMapWidth <= MAX_GAME_MAP_DIMENSION &&
    newMapHeight >= MIN_GAME_MAP_DIMENSION && newMapHeight <= MAX_GAME_MAP_DIMENSION;

  const loadSessions = useCallback(async () => {
    setError("");
    try {
      const result = await request<{ data: SessionSummary[] }>(`/api/campaigns/${campaignCode}/game-sessions`);
      setSessions(result.data ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось загрузить сессии"); }
    finally { setLoading(false); }
  }, [campaignCode]);

  const loadGame = useCallback(async (id: string) => {
    setError("");
    try {
      const result = await request<{ data: GameState }>(`/api/game-sessions/${id}`);
      setGame(result.data);
      const activeCombatant = result.data.combatants.find((item) => item.id === result.data.session.active_combatant_id);
      if (activeCombatant?.entity_type === "player" && activeCombatant.character_id) {
        try {
          const inventory = await request<{ data: { items: CombatPotion[] } }>(`/api/characters/${activeCombatant.character_id}/inventory`);
          const potions = (inventory.data.items ?? []).filter((item) => item.category === "consumable" && item.consumable && item.quantity > 0) as CombatPotion[];
          setActivePotions(potions);
          setPotionItemId((current) => potions.some((item) => item.id === current) ? current : potions[0]?.id ?? "");
        } catch { setActivePotions([]); setPotionItemId(""); }
      } else { setActivePotions([]); setPotionItemId(""); }
      const ownCombatant = !isMaster && viewerCharacterId ? result.data.combatants.find((item) => item.entity_type === "player" && item.character_id === viewerCharacterId) : null;
      setSelectedId(ownCombatant?.id ?? (isMaster ? result.data.combatants[0]?.id ?? null : null));
      setNotice("Состояние игровой сессии загружено.");
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось загрузить игру"); }
    finally { setLoading(false); }
  }, [isMaster, viewerCharacterId]);

  const syncOpenGame = useCallback(async (id: string) => {
    try {
      const result = await request<{ data: GameState }>(`/api/game-sessions/${id}`);
      setGame(result.data);
    } catch { /* Keep the last known state; manual refresh reports errors. */ }
  }, []);

  useEffect(() => { void Promise.resolve().then(() => loadSessions()); }, [loadSessions]);

  const openSessionId = game?.session.id ?? null;

  useEffect(() => {
    if (!openSessionId || busy) return;
    const timer = window.setInterval(() => { void syncOpenGame(openSessionId); }, 4000);
    return () => window.clearInterval(timer);
  }, [openSessionId, busy, syncOpenGame]);

  async function createSession() {
    setBusy(true); setError("");
    try {
      const result = await request<{ data: SessionSummary }>(`/api/campaigns/${campaignCode}/game-sessions`, {
        method: "POST", body: JSON.stringify({ title: newTitle, mapWidth: newMapWidth, mapHeight: newMapHeight }),
      });
      await loadSessions(); await loadGame(result.data.id);
    } catch (e) { setError(e instanceof Error ? e.message : "Не удалось создать сессию"); }
    finally { setBusy(false); }
  }

  async function refreshGame() {
    if (game) await loadGame(game.session.id);
  }

  async function mutate(url: string, body: Record<string, unknown>, success: string, method = "POST") {
    if (!game) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(url, { method, body: JSON.stringify(body) });
      await loadGame(game.session.id); setNotice(success);
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Действие не выполнено");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally { setBusy(false); }
  }

  async function addCombatantAt(x: number, y: number) {
    if (!game) return;
    const name = combatantName.trim() || (combatantKind === "monster" ? "Противник" : "Союзник");
    await mutate(`/api/game-sessions/${game.session.id}/combatants`, {
      expectedVersion: game.session.state_version, entityType: combatantKind, name,
      combatSide: combatantKind === "monster" ? "enemy" : npcCombatSide,
      positionX: x, positionY: y,
      statBlock: {
        abilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
        armorClass: 13, maxHitPoints: 12, hitPoints: 12, speed: 30,
        proficiencyBonus: 2, size: "medium",
        weapons: [{ id: "short-sword", name: "Короткий меч", damageDice: "1d6+1", damageType: "slashing", ability: "str", proficient: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee", hand: "main" }],
        attackProfile: { attacksPerAction: 1 },
      },
    }, `${name} добавлен в клетку ${x}, ${y}.`);
  }

  async function addPlayerCharacterAt(id: string, x: number, y: number) {
    if (!game) return;
    await mutate(`/api/game-sessions/${game.session.id}/player-characters`, {
      expectedVersion: game.session.state_version, characterId: id, positionX: x, positionY: y,
    }, `Персонаж кампании добавлен в клетку ${x}, ${y}.`);
  }

  async function moveTo(x: number, y: number) {
    if (!game || !selected || busy) return;
    if (!canMoveSelected) { setError(game.session.mode === "combat" ? "Перемещать своего героя можно только в его ход." : "Можно перемещать только своего персонажа."); return; }
    setBusy(true); setError(""); setNotice(""); setLastOpportunityAttacks([]);
    try {
      const response = await request<{ data: { opportunityAttacks?: OpportunityAttackDisplay[]; movementInterrupted?: boolean } }>(
        `/api/game-sessions/${game.session.id}/combatants/${selected.id}/move`,
        { method: "POST", body: JSON.stringify({ expectedVersion: game.session.state_version, destinationX: x, destinationY: y }) },
      );
      const opportunityAttacks = response.data.opportunityAttacks ?? [];
      setLastOpportunityAttacks(opportunityAttacks);
      await loadGame(game.session.id);
      setNotice(response.data.movementInterrupted
        ? `${selected.name}: движение прервано провоцированной атакой.`
        : opportunityAttacks.length > 0
          ? `${selected.name} переместился под ${opportunityAttacks.length} провоцированной атакой.`
          : `${selected.name} перемещён.`);
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Перемещение не выполнено");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally { setBusy(false); }
  }

  async function saveCombatantState() {
    if (!game || !selected || !isMaster) return;
    const hitPoints = Number(editHitPoints);
    const temporaryHitPoints = Number(editTemporaryHitPoints);
    await mutate(
      `/api/game-sessions/${game.session.id}/combatants/${selected.id}/state`,
      {
        expectedVersion: game.session.state_version,
        hitPoints,
        temporaryHitPoints,
        conditions: editConditions,
      },
      `Состояние «${selected.name}» обновлено.`,
    );
  }

  async function removeCombatant(combatant: Combatant) {
    if (!game || !isMaster || busy) return;
    if (!window.confirm(`Убрать «${combatant.name}» из этой игровой сессии? Персонаж кампании при этом не удаляется.`)) return;
    await mutate(
      `/api/game-sessions/${game.session.id}/combatants/${combatant.id}`,
      { expectedVersion: game.session.state_version },
      `«${combatant.name}» убран с доски и из инициативы.`,
      "DELETE",
    );
    if (selectedId === combatant.id) setSelectedId(null);
  }

  function toggleCondition(condition: string) {
    setEditConditions((current) =>
      current.includes(condition) ? current.filter((item) => item !== condition) : [...current, condition]
    );
  }

  async function performCombatAction(action: "dash" | "disengage" | "bonus_dash" | "bonus_disengage") {
    const isBonus = action.startsWith("bonus_");
    if (!game || (isBonus ? !canUseCunningAction : !canUseAction)) return;
    const isDash = action.endsWith("dash");
    await mutate(
      `/api/game-sessions/${game.session.id}/actions`,
      { expectedVersion: game.session.state_version, action },
      `${isDash ? "Рывок" : "Отход"} ${isBonus ? "бонусным действием" : "действием"} выполнен${isDash ? ": запас движения увеличен." : ": провоцированные атаки не сработают в этот ход."}`,
    );
  }

  async function rollDeathSave() {
    if (!game || !active || !canRollDeathSave) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await request<{ data: { roll: number; outcome: string; successes: number; failures: number; status: string; hit_points: number } }>(
        `/api/game-sessions/${game.session.id}/death-saves`,
        { method: "POST", body: JSON.stringify({ expectedVersion: game.session.state_version }) },
      );
      const result = response.data;
      const outcomeLabels: Record<string, string> = {
        critical_success: "натуральная 20 — персонаж приходит в сознание с 1 HP",
        critical_failure: "натуральная 1 — два провала",
        success: "успех",
        failure: "провал",
        stable: "три успеха — персонаж стабилизирован",
        dead: "три провала — персонаж погиб",
      };
      await loadGame(game.session.id);
      setNotice(`${active.name}: d20 = ${result.roll} — ${outcomeLabels[result.outcome] ?? result.outcome}. Успехи ${result.successes}/3, провалы ${result.failures}/3.`);
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Спасбросок от смерти не выполнен");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally {
      setBusy(false);
    }
  }

  async function consumeActiveConsumable() {
    if (!game || !active || !potionItemId || !canUseAction || !selectedConsumable) return;
    if (selectedConsumable.consumable?.kind === "resurrection_scroll" && !effectiveResurrectionTarget) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await request<{ data: { itemName: string; targetName?: string; revivedHitPoints?: number; notation?: string; rolls?: number[]; modifier?: number; total?: number; healingApplied?: number; hitPoints?: number } }>(
        `/api/game-sessions/${game.session.id}/consumables/use`,
        { method: "POST", body: JSON.stringify({ expectedVersion: game.session.state_version, itemId: potionItemId, ...(selectedConsumable.consumable?.kind === "resurrection_scroll" && effectiveResurrectionTarget ? { targetId: effectiveResurrectionTarget.id } : selectedConsumable.consumable?.kind !== "resurrection_scroll" && effectivePotionTarget ? { targetId: effectivePotionTarget.id } : {}) }) },
      );
      const result = response.data;
      await loadGame(game.session.id);
      if (result.targetName) {
        setNotice(`${active.name} использует «${result.itemName}» и воскрешает ${result.targetName}. Персонаж возвращается с ${result.revivedHitPoints ?? 1} HP.`);
      } else {
        setNotice(`${active.name} использует «${result.itemName}»: ${result.notation} (${result.rolls?.join(" + ") ?? ""}${result.modifier ? ` ${result.modifier > 0 ? "+" : "−"} ${Math.abs(result.modifier)}` : ""}) = ${result.total}. Восстановлено ${result.healingApplied} HP; теперь ${result.hitPoints} HP.`);
      }
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось использовать расходник");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally { setBusy(false); }
  }

  async function castSelectedSpell() {
    if (!game || !active || !selectedSpell || effectiveSpellTargets.length === 0) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await request<SpellCastResponse>(
        `/api/game-sessions/${game.session.id}/spells/cast`,
        { method: "POST", body: JSON.stringify({ expectedVersion: game.session.state_version, spellId: selectedSpell.id, targetIds: effectiveSpellTargets.map((target) => target.id), slotLevel: effectiveSpellSlotLevel }) },
      );
      const result = response.data.cast.targets[0];
      setLastSpellResult(response.data);
      await loadGame(game.session.id);
      const details = [
        result.attackRoll !== undefined ? `атака d20 ${result.attackRoll} (итого ${result.attackTotal})` : "",
        result.savingThrows?.map((save) => `спасбросок ${save.roll} (${save.total}/${save.dc}) — ${save.success ? "успех" : "провал"}`).join("; ") ?? "",
        result.damageApplied > 0 ? `урон ${result.damageApplied}` : "",
        result.healingApplied > 0 ? `лечение ${result.healingApplied}` : "",
        result.conditionsApplied.length > 0 ? `состояния: ${result.conditionsApplied.join(", ")}` : "",
      ].filter(Boolean).join(" · ");
      setNotice(`${active.name} применяет «${response.data.spell.name}» к ${effectiveSpellTargets.map((target) => target.name).join(", ")}. ${details || "Эффект применён."}`);
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось применить заклинание");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally { setBusy(false); }
  }

  async function attack(target: Combatant, attackKind: "attack" | "offhand" = "attack") {
    if (!game || !active) return;

    const weaponId = attackKind === "offhand" ? effectiveOffhandWeaponId : effectiveAttackWeaponId;
    const weapon = activeWeapons.find((item) => item.id === weaponId);

    if (!weapon) {
      setError(attackKind === "offhand"
        ? "Не выбрано оружие второй руки."
        : `У ${active.name} нет выбранного оружия.`);
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await request<{
        data: {
          attack: {
            attacker: { name: string };
            target: { name: string };
            weapon: { name: string };
            d20Rolls: number[];
            naturalRoll: number;
            attackTotal: number;
            targetArmorClass: number;
            hit: boolean;
            critical: boolean;
            damage?: { notation: string; rolls: number[]; modifier: number; total: number };
            damageApplied: number;
            targetHitPoints: number;
            modifierReasons: string[];
            advantageMode: string;
            distanceFeet: number;
          };
        };
      }>(`/api/game-sessions/${game.session.id}/attacks`, {
        method: "POST",
        body: JSON.stringify({
          expectedVersion: game.session.state_version,
          targetId: target.id,
          weaponId: weapon.id,
          attackKind,
        }),
      });
      const result = response.data.attack;
      setLastAttack({
        attackerName: result.attacker.name,
        targetName: result.target.name,
        weaponName: result.weapon.name,
        d20Rolls: result.d20Rolls,
        naturalRoll: result.naturalRoll,
        attackTotal: result.attackTotal,
        targetArmorClass: result.targetArmorClass,
        hit: result.hit,
        critical: result.critical,
        damage: result.damage,
        damageApplied: result.damageApplied,
        targetHitPoints: result.targetHitPoints,
        modifierReasons: result.modifierReasons ?? [],
        advantageMode: result.advantageMode,
        distanceFeet: result.distanceFeet,
      });
      await loadGame(game.session.id);
      setNotice(`${result.attacker.name}: ${result.hit ? "попадание" : "промах"} по ${result.target.name}.`);
      await loadSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Атака не выполнена");
      if (e instanceof Error && /верси|изменил|устарел/i.test(e.message)) await loadGame(game.session.id);
    } finally {
      setBusy(false);
    }
  }


  async function runNpcTurns() {
    if (!game || !isMaster || busy || npcRunLockRef.current) return;
    if (game.session.mode !== "combat" || game.session.status !== "active") return;

    const sessionId = game.session.id;
    npcRunLockRef.current = true;
    setNpcTurnsRunning(true);
    setBusy(true);
    setError("");
    setNotice("Автоматические ходы NPC запущены.");

    let currentGame: GameState = game;
    let turnsExecuted = 0;
    let intentsExecuted = 0;

    const maxTurns = 20;
    const maxIntentsPerTurn = 8;

    try {
      currentGame = (await request<{ data: GameState }>(
        `/api/game-sessions/${sessionId}`,
      )).data;
      setGame(currentGame);

      while (turnsExecuted < maxTurns) {
        if (
          currentGame.session.mode !== "combat" ||
          currentGame.session.status !== "active"
        ) {
          break;
        }

        const actor = currentGame.combatants.find(
          (item) => item.id === currentGame.session.active_combatant_id,
        );

        // Автоматизация никогда не исполняет ход игрока.
        if (!actor || actor.entity_type === "player") break;

        if (actor.stat_block.hitPoints <= 0) {
          throw new Error(
            `Активный NPC ${actor.name} имеет 0 HP. Автоматизация остановлена.`,
          );
        }

        let shouldEndTurn = false;
        let actorTurnInterrupted = false;
        let intentsThisTurn = 0;

        // Повторно планируем действия после каждого успешного исполнения.
        while (intentsThisTurn < maxIntentsPerTurn) {
          const planResponse = await request<{
            data: {
              activeCombatantId: string;
              intent:
                | {
                    kind: "attack";
                    targetId: string;
                    attack: { weaponId?: string };
                  }
                | {
                    kind: "cast_spell";
                    spellId: string;
                    targetIds: string[];
                    slotLevel: number;
                  }
                | {
                    kind: "move";
                    path: { x: number; y: number }[];
                  }
                | { kind: "wait" };
            };
          }>(`/api/game-sessions/${sessionId}/npc-turns/plan`, {
            method: "POST",
            body: JSON.stringify({
              expectedVersion: currentGame.session.state_version,
            }),
          });

          const plan = planResponse.data;

          if (plan.activeCombatantId !== actor.id) {
            throw new Error(
              "Активный участник изменился во время планирования NPC.",
            );
          }

          if (plan.intent.kind === "wait") {
            shouldEndTurn = true;
            break;
          }

          const versionBeforeAction = currentGame.session.state_version;

          if (plan.intent.kind === "cast_spell") {
            await request(
              `/api/game-sessions/${sessionId}/spells/cast`,
              {
                method: "POST",
                body: JSON.stringify({
                  expectedVersion: versionBeforeAction,
                  spellId: plan.intent.spellId,
                  targetIds: plan.intent.targetIds,
                  slotLevel: plan.intent.slotLevel,
                }),
              },
            );
          } else if (plan.intent.kind === "attack") {
            const weaponId = plan.intent.attack.weaponId;

            if (!weaponId) {
              throw new Error(
                `Для атаки NPC ${actor.name} не найден weaponId.`,
              );
            }

            await request(
              `/api/game-sessions/${sessionId}/attacks`,
              {
                method: "POST",
                body: JSON.stringify({
                  expectedVersion: versionBeforeAction,
                  targetId: plan.intent.targetId,
                  weaponId,
                  attackKind: "attack",
                }),
              },
            );
          } else if (plan.intent.kind === "move") {
            const path = plan.intent.path;
            const destination = path[path.length - 1];

            if (
              !destination ||
              (
                destination.x === actor.position_x &&
                destination.y === actor.position_y
              )
            ) {
              // Не повторяем перемещение, которое ничего не меняет.
              shouldEndTurn = true;
              break;
            }

            await request(
              `/api/game-sessions/${sessionId}/combatants/${actor.id}/move`,
              {
                method: "POST",
                body: JSON.stringify({
                  expectedVersion: versionBeforeAction,
                  destinationX: destination.x,
                  destinationY: destination.y,
                }),
              },
            );
          } else {
            throw new Error("План NPC содержит неизвестное действие.");
          }

          intentsThisTurn++;
          intentsExecuted++;

          // Получаем подтверждённое сервером состояние после действия.
          currentGame = (await request<{ data: GameState }>(
            `/api/game-sessions/${sessionId}`,
          )).data;
          setGame(currentGame);

          if (
            currentGame.session.mode !== "combat" ||
            currentGame.session.status !== "active"
          ) {
            actorTurnInterrupted = true;
            break;
          }

          // Не продолжаем и не завершаем чужой ход.
          if (currentGame.session.active_combatant_id !== actor.id) {
            actorTurnInterrupted = true;
            break;
          }

          if (currentGame.session.state_version <= versionBeforeAction) {
            throw new Error(
              `Действие NPC ${actor.name} не изменило версию состояния. Автоматизация остановлена.`,
            );
          }

          const updatedActor = currentGame.combatants.find(
            (item) => item.id === actor.id,
          );

          if (!updatedActor || updatedActor.stat_block.hitPoints <= 0) {
            shouldEndTurn = true;
            break;
          }
        }

        if (actorTurnInterrupted) break;

        // При достижении лимита завершаем ход, чтобы не зациклиться.
        if (intentsThisTurn >= maxIntentsPerTurn) {
          shouldEndTurn = true;
        }

        if (!shouldEndTurn) {
          // Защитный выход: не оставляем цикл без понятного результата.
          shouldEndTurn = true;
        }

        if (
          currentGame.session.mode !== "combat" ||
          currentGame.session.status !== "active"
        ) {
          break;
        }

        if (currentGame.session.active_combatant_id !== actor.id) {
          break;
        }

        // Ход завершается только после завершения последовательности действий.
        await request(
          `/api/game-sessions/${sessionId}/end-turn`,
          {
            method: "POST",
            body: JSON.stringify({
              expectedVersion: currentGame.session.state_version,
            }),
          },
        );

        turnsExecuted++;

        currentGame = (await request<{ data: GameState }>(
          `/api/game-sessions/${sessionId}`,
        )).data;
        setGame(currentGame);
      }

      if (
        currentGame.session.mode !== "combat" ||
        currentGame.session.status !== "active"
      ) {
        setNotice(
          `Бой завершён. Ходов NPC: ${turnsExecuted}, действий: ${intentsExecuted}.`,
        );
      } else {
        const nextActor = currentGame.combatants.find(
          (item) => item.id === currentGame.session.active_combatant_id,
        );

        if (nextActor?.entity_type === "player") {
          setNotice(
            `Ход игрока: ${nextActor.name}. Ходов NPC: ${turnsExecuted}, действий: ${intentsExecuted}.`,
          );
        } else if (turnsExecuted >= maxTurns) {
          setNotice(
            `Достигнут лимит автоматизации. Ходов NPC: ${turnsExecuted}, действий: ${intentsExecuted}.`,
          );
        } else {
          setNotice(
            `Автоматизация остановлена. Ходов NPC: ${turnsExecuted}, действий: ${intentsExecuted}.`,
          );
        }
      }
    } catch (e) {
      // После ошибки не повторяем действие автоматически.
      try {
        currentGame = (await request<{ data: GameState }>(
          `/api/game-sessions/${sessionId}`,
        )).data;
        setGame(currentGame);
      } catch {
        // Оставляем последнее доступное состояние.
      }

      setError(
        e instanceof Error
          ? e.message
          : "Ошибка автоматического хода NPC.",
      );
    } finally {
      npcRunLockRef.current = false;
      setNpcTurnsRunning(false);
      setBusy(false);
    }
  }
  return (
    <section className="mt-8 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[.25em] text-[#a88b52]">Виртуальный игровой стол</div>
          <h2 className="mt-1 text-2xl font-bold text-[#e7c875]">Зал тактических сражений</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#a99b82]">{isMaster ? "Мастер управляет участниками, размещает героев и противников и ведёт бой." : "Общий игровой стол кампании: наблюдай за картой и управляй только своим героем."}</p>
        </div>
        <div className="rounded-lg border border-[#594526] bg-[#20190f] px-3 py-2 text-xs uppercase tracking-wider text-[#c5a75f]">Тёмное фэнтези · {game ? `${game.session.map_width}×${game.session.map_height}` : `${newMapWidth}×${newMapHeight}`}</div>
      </div>

      {error && <div role="alert" className="rounded-lg border border-red-900/80 bg-red-950/50 px-4 py-3 text-sm text-red-200">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-900/70 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      {!game ? (
        <div className={`${panel} p-5`}>
          <div className="mb-4 flex items-center justify-between gap-3"><h3 className="text-lg font-semibold text-[#e4d3ad]">Игровые сессии кампании</h3><button className={quietButton} onClick={() => { setLoading(true); void loadSessions(); }} disabled={loading}>{loading ? "Загрузка…" : "Обновить"}</button></div>
          {isMaster && <div className="mb-5 space-y-3">
            <div className="flex flex-wrap gap-2">
              <input aria-label="Название новой сессии" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={100} className="min-w-[220px] flex-1 rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2] outline-none focus:border-[#b18a37]" />
              <button className={goldButton} onClick={() => void createSession()} disabled={busy || !mapDimensionsAreValid || newTitle.length > 100}>{busy ? "Создание…" : "+ Создать игровую сессию"}</button>
            </div>
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-[#403426] bg-[#100d0a] p-3">
              <label className="grid gap-1 text-xs text-[#b9a783]">Ширина карты
                <input aria-label="Ширина карты" type="number" min={MIN_GAME_MAP_DIMENSION} max={MAX_GAME_MAP_DIMENSION} step={1} value={newMapWidth} onChange={(e) => setNewMapWidth(e.target.value === "" ? 0 : Number(e.target.value))} className="w-28 rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2] outline-none focus:border-[#b18a37]" />
              </label>
              <label className="grid gap-1 text-xs text-[#b9a783]">Высота карты
                <input aria-label="Высота карты" type="number" min={MIN_GAME_MAP_DIMENSION} max={MAX_GAME_MAP_DIMENSION} step={1} value={newMapHeight} onChange={(e) => setNewMapHeight(e.target.value === "" ? 0 : Number(e.target.value))} className="w-28 rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2] outline-none focus:border-[#b18a37]" />
              </label>
              <div className="flex flex-wrap gap-1">
                {[{ label: "20×20", width: 20, height: 20 }, { label: "30×20", width: 30, height: 20 }, { label: "40×30", width: 40, height: 30 }, { label: "50×50", width: 50, height: 50 }].map((preset) => (
                  <button key={preset.label} type="button" className={quietButton} onClick={() => { setNewMapWidth(preset.width); setNewMapHeight(preset.height); }}>{preset.label}</button>
                ))}
              </div>
              <p className="basis-full text-[11px] text-[#897b64]">Допустимый размер каждой стороны: {MIN_GAME_MAP_DIMENSION}–{MAX_GAME_MAP_DIMENSION} клеток. Большие карты прокручиваются отдельно от страницы.</p>
            </div>
          </div>}
          {sessions.length === 0 ? <p className="rounded-lg border border-dashed border-[#4a3b28] p-5 text-center text-sm text-[#9c8d74]">{isMaster ? "Пока нет игровых сессий. Создай первую, чтобы открыть карту." : "Мастер ещё не создал игровую сессию для этой кампании."}</p> :
            <div className="grid gap-2 md:grid-cols-2">{sessions.map((session) => <button key={session.id} onClick={() => void loadGame(session.id)} className="flex items-center justify-between gap-3 rounded-lg border border-[#493923] bg-[#211a13] p-4 text-left transition hover:border-[#b18a37]"><span><span className="block font-semibold text-[#e5d4af]">{session.title}</span><span className="mt-1 block text-xs text-[#9d8e75]">{session.map_width}×{session.map_height} · {session.mode === "combat" ? `Раунд ${session.current_round}` : "Подготовка"}</span></span><span className="text-xs text-[#c5a75f]">Открыть →</span></button>)}</div>}
        </div>
      ) : (
        <div className="space-y-3">
          <div className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
            <div><button onClick={() => { setGame(null); setSelectedId(null); setLoading(true); void loadSessions(); }} className="mb-1 text-xs text-[#bda66f] hover:text-[#f0d88e]">← Все сессии</button><h3 className="text-lg font-semibold text-[#ead8b4]">{game.session.title}</h3><p className="text-xs text-[#9b8b70]">Версия состояния: {game.session.state_version} · {game.session.mode === "combat" ? `Бой · раунд ${game.session.current_round}` : "Режим подготовки"}</p>{game.session.mode !== "combat" && game.recentEvents[0]?.event_type === "combat_ended" && <p className="mt-2 rounded-lg border border-[#78602c] bg-[#2b2113] px-3 py-2 text-xs text-[#e7c875]">Бой завершён: все противники повержены. Имена и трупы противников оставлены на карте.</p>}</div>
            <div className="flex flex-wrap gap-2">{isMaster && game.session.mode !== "combat" && <button className={goldButton} disabled={busy || game.combatants.length < 2} onClick={() => void mutate(`/api/game-sessions/${game.session.id}/start-combat`, { expectedVersion: game.session.state_version }, "Бой начат. Инициатива рассчитана сервером.")}>Начать бой</button>}{isMaster && game.session.mode === "combat" && <button className={goldButton} disabled={busy || npcTurnsRunning} onClick={() => void runNpcTurns()}>{npcTurnsRunning ? "NPC действуют…" : "Запустить ходы NPC"}</button>}{canRollDeathSave && <button className={goldButton} disabled={busy} onClick={() => void rollDeathSave()}>Бросить спасбросок от смерти</button>}{game.session.mode === "combat" && canEndActiveTurn && <button className={goldButton} disabled={busy || canRollDeathSave} onClick={() => void mutate(`/api/game-sessions/${game.session.id}/end-turn`, { expectedVersion: game.session.state_version }, "Ход завершён.")}>Завершить ход →</button>}<button className={quietButton} onClick={() => void refreshGame()} disabled={busy || loading}>↻ Обновить</button></div>
          </div>

          {game.session.mode === "combat" && (
            <section className={`${panel} space-y-3 p-4`} aria-label="Панель боевых действий">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-[.2em] text-[#a88b52]">Сейчас ходит</div>
                  <h3 className="mt-1 text-lg font-bold text-[#e7c875]">{active?.name ?? "Нет активного участника"}</h3>
                  {active && <p className="mt-1 text-xs text-[#b9a783]">HP {active.stat_block.hitPoints}/{active.stat_block.maxHitPoints} · КД {active.stat_block.armorClass} · Скорость {active.stat_block.speed} фт. · Осталось движения {Math.max(0, active.stat_block.speed + Number(active.resources?.dash_bonus ?? 0) - Number(active.resources?.movement_used ?? 0))} фт. · Раунд {game.session.current_round}</p>}
                  {active?.entity_type === "player" && active.stat_block.hitPoints === 0 && <p className="mt-1 text-xs text-amber-200">Спасброски от смерти: {activeDeathSaves?.successes ?? 0}/3 успехов · {activeDeathSaves?.failures ?? 0}/3 провалов · {activeDeathSaves?.status === "dead" ? "погиб" : activeDeathSaves?.status === "stable" ? "стабилизирован" : "без сознания"}</p>}
                </div>
                <span className={`rounded-full border px-3 py-1 text-xs ${canEndActiveTurn ? "border-emerald-800 bg-emerald-950/40 text-emerald-200" : "border-[#594526] bg-[#20190f] text-[#c5a75f]"}`}>
                  {canEndActiveTurn ? (isMaster ? "Управление мастера" : "Ваш ход") : "Ход другого участника"}
                </span>
              </div>
              {canEndActiveTurn ? (
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
                  <label className="block text-xs text-[#b9a783]">
                    Оружие основной руки
                    <select value={effectiveAttackWeaponId} onChange={(event) => setAttackWeaponId(event.target.value)} disabled={busy || mainHandWeapons.length === 0} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                      {mainHandWeapons.length === 0 ? <option value="">Нет доступного оружия</option> : mainHandWeapons.map((weapon) => <option key={weapon.id} value={weapon.id}>{weapon.name} ({weapon.damageDice})</option>)}
                    </select>
                  </label>
                  <label className="block text-xs text-[#b9a783]">
                    Противник в радиусе атаки
                    <select value={effectiveAttackTarget?.id ?? ""} onChange={(event) => setAttackTargetId(event.target.value)} disabled={busy || attackTargets.length === 0} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                      {attackTargets.length === 0 ? <option value="">Нет доступных целей</option> : attackTargets.map((target) => <option key={target.id} value={target.id}>{target.name} · {target.stat_block.hitPoints}/{target.stat_block.maxHitPoints} HP · КД {target.stat_block.armorClass}</option>)}
                    </select>
                  </label>
                  <button className={goldButton} disabled={busy || !effectiveAttackWeaponId || !effectiveAttackTarget} onClick={() => effectiveAttackTarget && void attack(effectiveAttackTarget, "attack")}>
                    ⚔ Атаковать
                  </button>
                  {offhandWeapons.length > 0 && <div className="md:col-span-3 flex flex-wrap items-center gap-2 border-t border-[#403426] pt-3">
                    <label className="text-xs text-[#b9a783]">Вторая рука
                      <select value={effectiveOffhandWeaponId} onChange={(event) => setOffhandWeaponId(event.target.value)} disabled={busy} className="ml-2 rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {offhandWeapons.map((weapon) => <option key={weapon.id} value={weapon.id}>{weapon.name} ({weapon.damageDice})</option>)}
                      </select>
                    </label>
                    <button className={quietButton} disabled={busy || !effectiveOffhandWeaponId || !effectiveAttackTarget} onClick={() => effectiveAttackTarget && void attack(effectiveAttackTarget, "offhand")}>Атака второй рукой</button>
                  </div>}
                  <div className="md:col-span-3 flex flex-wrap gap-2 border-t border-[#403426] pt-3">
                    <button className={quietButton} disabled={busy || !canUseAction} onClick={() => void performCombatAction("dash")}>Рывок · действие</button>
                    <button className={quietButton} disabled={busy || !canUseAction} onClick={() => void performCombatAction("disengage")}>Отход · действие</button>
                    {canUseCunningAction && <>
                      <button className={quietButton} disabled={busy} onClick={() => void performCombatAction("bonus_dash")}>Рывок · бонус</button>
                      <button className={quietButton} disabled={busy} onClick={() => void performCombatAction("bonus_disengage")}>Отход · бонус</button>
                    </>}
                  </div>
                  {usableSpells.length > 0 && <div className="md:col-span-3 grid gap-2 rounded-lg border border-[#594526] bg-[#100d0a] p-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-end">
                    <label className="block text-xs text-[#b9a783]">Заклинание
                      <select value={effectiveSpellId} onChange={(event) => { setSpellId(event.target.value); const next = DND5E_2014_SPELLS.find((spell) => spell.id === event.target.value); setSpellSlotLevel(String(next?.level ?? 0)); }} disabled={busy} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {usableSpells.map((spell) => <option key={spell.id} value={spell.id}>Ур. {spell.level} · {spell.name} ({spell.rangeFeet} фт.)</option>)}
                      </select>
                    </label>
                    <label className="block text-xs text-[#b9a783]">Цели в пределах дальности · максимум {selectedSpell?.maxTargets ?? 1}
                      <select multiple size={Math.min(4, Math.max(2, spellTargets.length))} value={effectiveSpellTargets.map((target) => target.id)} onChange={(event) => setSpellTargetIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value).slice(0, selectedSpell?.maxTargets ?? 1))} disabled={busy || spellTargets.length === 0} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {spellTargets.length === 0 ? <option value="">Нет доступных целей</option> : spellTargets.map((target) => <option key={target.id} value={target.id}>{target.name} · {target.stat_block.hitPoints}/{target.stat_block.maxHitPoints} HP</option>)}
                      </select>
                    </label>
                    <button className={goldButton} disabled={busy || effectiveSpellTargets.length === 0 || !selectedSpell || (selectedSpell.level > 0 && (activeSpellSlots?.current?.[String(effectiveSpellSlotLevel)] ?? 0) < 1)} onClick={() => void castSelectedSpell()}>✧ Применить</button>
                    {selectedSpell && selectedSpell.level > 0 && <label className="block text-xs text-[#b9a783] sm:col-span-3">Ячейка заклинания
                      <select value={String(effectiveSpellSlotLevel)} onChange={(event) => setSpellSlotLevel(event.target.value)} disabled={busy} className="mt-1 rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {Array.from({ length: 10 - selectedSpell.level }, (_, index) => selectedSpell.level + index).map((level) => <option key={level} value={level}>Уровень {level} · доступно {activeSpellSlots?.current?.[String(level)] ?? 0}</option>)}
                      </select>
                    </label>}
                    <p className="text-[11px] text-[#8f8068] sm:col-span-3">Доступны только известные и подготовленные заклинания. Дальность и линия видимости проверяются сервером; ячейка и действие списываются атомарно.</p>
                  </div>}
                  {activeSpellcasting && usableSpells.length === 0 && <p className="text-[11px] text-[#8f8068] md:col-span-3">Нет подготовленных заклинаний для этого персонажа.</p>}
                  {activePotions.length > 0 && <div className="md:col-span-3 flex flex-wrap items-end gap-2 border-t border-[#403426] pt-3">
                    <label className="min-w-[220px] flex-1 text-xs text-[#b9a783]">Расходник из инвентаря
                      <select value={potionItemId} onChange={(event) => setPotionItemId(event.target.value)} disabled={busy} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {activePotions.map((item) => <option key={item.id} value={item.id}>{item.name} × {item.quantity}</option>)}
                      </select>
                    </label>
                    {selectedConsumable?.consumable?.kind === "resurrection_scroll" ? <label className="min-w-[220px] flex-1 text-xs text-[#b9a783]">Погибший персонаж
                      <select value={effectiveResurrectionTarget?.id ?? ""} onChange={(event) => setResurrectionTargetId(event.target.value)} disabled={busy || deadPlayerTargets.length === 0} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {deadPlayerTargets.length === 0 ? <option value="">Нет погибших персонажей</option> : deadPlayerTargets.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
                      </select>
                    </label> : <label className="min-w-[220px] flex-1 text-xs text-[#b9a783]">Кому передать зелье
                      <select value={effectivePotionTarget?.id ?? ""} onChange={(event) => setPotionTargetId(event.target.value)} disabled={busy || potionTargets.length === 0} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                        {potionTargets.length === 0 ? <option value="">Нет союзников в пределах 5 футов</option> : potionTargets.map((target) => <option key={target.id} value={target.id}>{target.name} · {target.stat_block.hitPoints}/{target.stat_block.maxHitPoints} HP</option>)}
                      </select>
                    </label>}
                    <button className={quietButton} disabled={busy || !potionItemId || !canUseAction || (selectedConsumable?.consumable?.kind === "resurrection_scroll" ? !effectiveResurrectionTarget : !effectivePotionTarget || effectivePotionTarget.stat_block.hitPoints >= effectivePotionTarget.stat_block.maxHitPoints)} onClick={() => void consumeActiveConsumable()}>{selectedConsumable?.consumable?.kind === "resurrection_scroll" ? "Воскресить · действие" : "Использовать · действие"}</button>
                    <p className="basis-full text-[11px] text-[#8f8068]">Зелье восстанавливает HP выбранному союзнику в пределах 5 футов. Свиток возвращает погибшего персонажа с 1 HP. Действие и расход предмета фиксируются одной транзакцией.</p>
                  </div>}
                  <p className="text-[11px] text-[#8f8068] md:col-span-3">Цели в списке отфильтрованы по дальности и видимости. Рывок добавляет скорость к движению; Отход отключает провоцированные атаки на этот ход.</p>
                </div>
              ) : <p className="text-sm text-[#a99b82]">Сейчас действует {active?.name ?? "другой участник"}. Ваши боевые действия станут доступны в ваш ход.</p>}
            </section>
          )}

          {lastSpellResult && (
            <section className={`${panel} space-y-3 p-4`} aria-live="polite" aria-label="Результат заклинания">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs uppercase tracking-[.2em] text-[#a88b52]">Результат заклинания</div>
                  <h3 className="mt-1 text-base font-bold text-[#ead8b4]">{lastSpellResult.spell.name} · ячейка {lastSpellResult.cast.slotLevelUsed}</h3>
                </div>
                <span className="rounded-full border border-[#9d782a] bg-[#3b2b15] px-3 py-1 text-xs font-bold text-[#f4dfaa]">Заклинание применено</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {lastSpellResult.cast.targets.map((result, index) => {
                  const targetName = game?.combatants.find((item) => item.id === result.creature.id)?.name ?? result.creature.name;
                  return <div key={`${result.creature.id}-${index}`} className="rounded-lg border border-[#493923] bg-[#100d0a] p-3">
                    <div className="text-xs text-[#9b8b70]">Цель</div>
                    <div className="mt-1 font-semibold text-[#ead8b4]">{targetName}</div>
                    {result.attackRoll !== undefined && <div className="mt-2 flex items-center gap-2 text-sm text-[#d8c8a8]"><span className="inline-flex h-8 w-8 animate-bounce items-center justify-center rounded-md border border-[#9d782a] bg-[#3b2b15] text-lg font-black text-[#f4dfaa]">{result.attackRoll}</span>Атака +{lastSpellResult.cast.spellAttackBonus} = {result.attackTotal}</div>}
                    {result.savingThrows.map((save, saveIndex) => <div key={saveIndex} className="mt-2 flex items-center gap-2 text-xs text-[#d8c8a8]"><span className="inline-flex h-7 w-7 animate-bounce items-center justify-center rounded-md border border-[#9d782a] bg-[#3b2b15] font-bold text-[#f4dfaa]">{save.roll}</span>Спасбросок {save.total} против Сл {save.dc}: {save.success ? "успех" : "провал"}</div>)}
                    {result.damageRolls.map((roll, rollIndex) => <p key={`damage-${rollIndex}`} className="mt-2 text-xs text-red-200">Урон {roll.damageType}: {roll.notation}{result.critical ? " ×2 (крит.)" : ""} ({roll.rolls.join(" + ")}) = {roll.total}{roll.halved ? ` → ${roll.effectiveTotal} после спасброска` : ""}; применено {roll.damageApplied}</p>)}
                    {result.healingRolls.map((roll, rollIndex) => <p key={`healing-${rollIndex}`} className="mt-2 text-xs text-emerald-200">Лечение: {roll.notation} ({roll.rolls.join(" + ")}) {roll.modifier ? `${roll.modifier > 0 ? "+" : "−"} ${Math.abs(roll.modifier)}` : ""} = {roll.total + roll.modifier}; восстановлено {roll.healingApplied} HP</p>)}
                    {result.damageApplied > 0 && <p className="mt-2 text-sm text-red-200">Нанесено урона: {result.damageApplied}</p>}
                    {result.healingApplied > 0 && <p className="mt-2 text-sm text-emerald-200">Восстановлено HP: {result.healingApplied}</p>}
                    {result.conditionsApplied.length > 0 && <p className="mt-2 text-xs text-amber-200">Состояния: {result.conditionsApplied.join(", ")}</p>}
                    {!result.damageApplied && !result.healingApplied && result.conditionsApplied.length === 0 && <p className="mt-2 text-xs text-[#9b8b70]">Эффект не изменил состояние цели.</p>}
                  </div>;
                })}
              </div>
              {lastSpellResult.concentrationChecks.length > 0 && <div className="rounded-lg border border-[#493923] bg-[#100d0a] p-3 text-xs text-[#d8c8a8]">
                <div className="font-semibold text-[#ead8b4]">Проверки концентрации</div>
                {lastSpellResult.concentrationChecks.map((check, index) => <p key={`${check.creatureId}-${index}`} className="mt-1">{game?.combatants.find((item) => item.id === check.creatureId)?.name ?? "Существо"}: d20 {check.roll} + модификаторы = {check.total} против Сл {check.dc} · {check.maintained ? "концентрация сохранена" : "концентрация прервана"}</p>)}
              </div>}
              <p className="text-xs text-[#9b8b70]">Бонус атаки заклинанием: +{lastSpellResult.cast.spellAttackBonus} · Сл спасброска: {lastSpellResult.cast.spellSaveDC} · Ячейка потрачена сервером.</p>
            </section>
          )}

          {lastOpportunityAttacks.length > 0 && (
            <section className={`${panel} space-y-3 p-4`} aria-live="polite" aria-label="Провоцированные атаки">
              <div className="text-xs uppercase tracking-[.2em] text-[#a88b52]">Провоцированные атаки</div>
              {lastOpportunityAttacks.map((attack, index) => <div key={`${attack.attacker}-${index}`} className="rounded-lg border border-[#493923] bg-[#100d0a] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-[#ead8b4]">{attack.attacker} · {attack.weapon} → {attack.targetName}</strong>
                  <span className={`text-xs font-bold ${attack.hit ? "text-red-200" : "text-emerald-200"}`}>{attack.hit ? (attack.critical ? "Критическое попадание" : "Попадание") : "Промах"}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#d8c8a8]">
                  <span className="inline-flex h-8 w-8 animate-bounce items-center justify-center rounded-md border border-[#9d782a] bg-[#3b2b15] text-lg font-black text-[#f4dfaa]">{attack.naturalRoll}</span>
                  <span>d20 {attack.d20Rolls.join(" / ")} → {attack.attackTotal} против КД {attack.targetArmorClass}</span>
                  <span>Урон: {attack.damage?.total ?? 0} · применено {attack.damageApplied}</span>
                  <span>Осталось HP: {attack.targetHitPoints}</span>
                </div>
                {attack.damage && <p className="mt-1 text-[11px] text-[#9b8b70]">{attack.damage.notation}: {attack.damage.rolls.join(" + ")}{attack.damage.modifier ? ` ${attack.damage.modifier > 0 ? "+" : "−"} ${Math.abs(attack.damage.modifier)}` : ""} · дистанция {attack.distanceFeet} фт.</p>}
              </div>)}
            </section>
          )}

          {lastAttack && (
            <section className={`${panel} space-y-3 p-4`} aria-live="polite" aria-label="Результат броска атаки">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs uppercase tracking-[.2em] text-[#a88b52]">Результат броска</div>
                  <h3 className="mt-1 text-base font-bold text-[#ead8b4]">{lastAttack.attackerName} · {lastAttack.weaponName} → {lastAttack.targetName}</h3>
                </div>
                <span className={`rounded-full border px-3 py-1 text-sm font-bold ${lastAttack.hit ? "border-emerald-700 bg-emerald-950/40 text-emerald-200" : "border-red-900 bg-red-950/30 text-red-200"}`}>
                  {lastAttack.hit ? (lastAttack.critical ? "Критическое попадание!" : "Попадание") : "Промах"}
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-[#493923] bg-[#100d0a] p-3">
                  <div className="text-xs text-[#9b8b70]">Бросок атаки · d20</div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="inline-flex h-10 w-10 animate-bounce items-center justify-center rounded-lg border border-[#9d782a] bg-[#3b2b15] text-xl font-black text-[#f4dfaa]">{lastAttack.naturalRoll}</span>
                    <span className="text-sm text-[#d8c8a8]">{lastAttack.d20Rolls.length > 1 ? `Кубики: ${lastAttack.d20Rolls.join(" / ")}` : "Один бросок"}</span>
                  </div>
                  <div className="mt-1 text-sm text-[#d8c8a8]">Итого: <strong>{lastAttack.attackTotal}</strong> против КД {lastAttack.targetArmorClass}</div>
                </div>
                <div className="rounded-lg border border-[#493923] bg-[#100d0a] p-3">
                  <div className="text-xs text-[#9b8b70]">Урон</div>
                  {lastAttack.damage ? <>
                    <div className="mt-1 text-lg font-bold text-[#f4dfaa]">{lastAttack.damage.total}</div>
                    <div className="text-xs text-[#d8c8a8]">{lastAttack.damage.notation} · кубики {lastAttack.damage.rolls.join(" + ")}{lastAttack.damage.modifier ? ` ${lastAttack.damage.modifier > 0 ? "+" : "−"} ${Math.abs(lastAttack.damage.modifier)}` : ""}</div>
                    <div className="mt-1 text-sm text-[#d8c8a8]">Применено: <strong>{lastAttack.damageApplied}</strong></div>
                  </> : <div className="mt-1 text-sm text-[#9b8b70]">Урон не наносится</div>}
                </div>
                <div className="rounded-lg border border-[#493923] bg-[#100d0a] p-3">
                  <div className="text-xs text-[#9b8b70]">Состояние цели</div>
                  <div className="mt-1 text-lg font-bold text-[#f4dfaa]">{lastAttack.targetHitPoints} HP</div>
                  <div className="text-xs text-[#d8c8a8]">Урон по HP/временным HP: {lastAttack.damageApplied} · дистанция {lastAttack.distanceFeet} фт.</div>
                </div>
              </div>
              {lastAttack.modifierReasons.length > 0 && <p className="text-xs text-[#b9a783]">Модификаторы: {lastAttack.modifierReasons.join(" · ")}</p>}
            </section>
          )}

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className={`${panel} min-w-0 p-3 sm:p-4`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h4 className="font-semibold text-[#e4d3ad]">Тактическая карта</h4><p className="text-xs text-[#97876e]">{placementMode ? "Режим размещения: нажми на свободную клетку карты." : isMaster ? "Выбери участника справа для перемещения или размещения." : game.session.mode === "combat" ? "В бою перемещать своего героя можно только в его ход." : "Выбери своего героя и нажми на свободную клетку для перемещения."}</p></div><span className="text-xs text-[#a98d54]">{game.session.map_width} × {game.session.map_height}</span></div>
              <div className="max-h-[70vh] overflow-auto rounded-lg border border-[#5b482c] bg-[#0d0b09] p-2">
                <div className="mx-auto grid w-max" style={{ gridTemplateColumns: `repeat(${game.session.map_width}, minmax(0, 27px))` }}>
                  {Array.from({ length: game.session.map_height * game.session.map_width }, (_, index) => {
                    const x = index % game.session.map_width; const y = Math.floor(index / game.session.map_width);
                    const occupant = combatantsByPosition.get(`${x},${y}`);
                    const isSelected = occupant?.id === selectedId; const isActive = occupant?.id === game.session.active_combatant_id;
                    return <button key={`${x}-${y}`} title={occupant ? `${occupant.name} (${x}, ${y})` : `Клетка ${x}, ${y}`} onClick={() => {
                      if (placementMode && !occupant) {
                        const mode = placementMode;
                        setPlacementMode(null);
                        if (mode.kind === "npc") void addCombatantAt(x, y);
                        else void addPlayerCharacterAt(mode.characterId, x, y);
                      } else if (occupant) {
                        setSelectedId(occupant.id);
                      } else if (canMoveSelected) {
                        void moveTo(x, y);
                      }
                    }} className={`relative flex h-[27px] w-[27px] items-center justify-center border text-[10px] transition ${occupant ? getCombatantTokenClass(occupant) : ((x + y) % 2 ? "border-[#393022] bg-[#242016] hover:bg-[#514027]" : "border-[#393022] bg-[#30291c] hover:bg-[#514027]")} ${isSelected ? "z-10 ring-2 ring-[#f2cf65]" : ""} ${isActive ? "after:absolute after:-right-1 after:-top-1 after:h-2 after:w-2 after:rounded-full after:bg-[#f4d36c]" : ""}`}><span className="font-bold">{occupant ? getCombatantTokenGlyph(occupant) : ""}</span></button>;
                  })}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[#a99b82]">{placementMode && <button className={quietButton} onClick={() => setPlacementMode(null)}>Отменить размещение</button>}<span>◆ Персонаж</span><span>✦ Враг</span><span>✚ Союзник</span><span>○ Нейтрал</span><span className="text-[#f0d36d]">● Активный ход</span><span className="text-[#f0d36d]">Жёлтая рамка — выбор</span></div>
            </div>

            <aside className="space-y-3">
              <div className={`${panel} p-4`}>
                <div className="mb-3 flex items-center justify-between"><h4 className="font-semibold text-[#e4d3ad]">Инициатива</h4><span className="text-xs text-[#a98d54]">{game.combatants.length} уч.</span></div>
                {sortedCombatants.length === 0 ? <p className="text-sm text-[#96876f]">Участников пока нет.</p> : <div className="space-y-2">{sortedCombatants.map((c, i) => {
                  const playerDead = c.entity_type === "player" && (c.resources?.death_saves as { status?: unknown } | undefined)?.status === "dead";
                  const defeated = (c.entity_type !== "player" && c.stat_block.hitPoints <= 0) || playerDead;
                  return <div key={c.id} className={`rounded-lg border p-2 ${c.id === selectedId ? "border-[#c49b43] bg-[#382b18]" : c.id === game.session.active_combatant_id ? "border-[#8c6b2b] bg-[#2b2114]" : "border-[#403426] bg-[#211a13]"}`}>
                    <button onClick={() => setSelectedId(c.id)} className="w-full text-left">
                      <div className="flex items-center justify-between gap-2"><span className={`truncate text-sm font-semibold ${defeated ? "text-[#8f8170] line-through" : "text-[#e5d6b7]"}`}>{i + 1}. {c.name}</span><span className="text-xs text-[#c6a85e]">{c.initiative ?? "—"}</span></div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#080706]"><div className="h-full bg-[#9c3d31]" style={{ width: `${Math.max(0, Math.min(100, c.stat_block.hitPoints / Math.max(1, c.stat_block.maxHitPoints) * 100))}%` }} /></div>
                      <div className="mt-1 flex justify-between text-[11px] text-[#9f9077]"><span>HP {c.stat_block.hitPoints}/{c.stat_block.maxHitPoints}{defeated ? " · Мёртв" : ""}</span><span>КД {c.stat_block.armorClass}</span></div>
                    </button>
                    {isMaster && <button type="button" disabled={busy} onClick={() => void removeCombatant(c)} className="mt-2 rounded-md border border-red-900/70 px-2 py-1 text-[11px] text-red-300 hover:bg-red-950/40 disabled:opacity-40">Убрать с доски</button>}
                  </div>;
                })}</div>}
              </div>
              {isMaster && selected && <div className={`${panel} p-4`}>
                <h4 className="mb-3 font-semibold text-[#e4d3ad]">Состояние участника</h4>
                <p className="mb-3 text-xs text-[#9b8b70]">{selected.name}{getCombatantSideLabel(selected) ? ` · ${getCombatantSideLabel(selected)}` : ""} · HP {selected.stat_block.hitPoints}/{selected.stat_block.maxHitPoints}</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1 text-xs text-[#b9a783]">Текущие HP
                    <input type="number" min={0} max={selected.stat_block.maxHitPoints} step={1} value={editHitPoints} onChange={(e) => setEditHitPoints(e.target.value)} className="w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]" />
                  </label>
                  <label className="grid gap-1 text-xs text-[#b9a783]">Временные HP
                    <input type="number" min={0} step={1} value={editTemporaryHitPoints} onChange={(e) => setEditTemporaryHitPoints(e.target.value)} className="w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]" />
                  </label>
                </div>
                <div className="mt-3">
                  <div className="mb-2 text-xs text-[#b9a783]">Состояния</div>
                  <div className="grid grid-cols-2 gap-1">
                    {conditionOptions.map(([value, label]) => {
                      const checked = editConditions.includes(value);
                      return <button key={value} type="button" aria-pressed={checked} onClick={() => toggleCondition(value)} disabled={busy} className={`rounded-md border px-2 py-1.5 text-left text-[11px] ${checked ? "border-[#b18a37] bg-[#493719] text-[#f4dfaa]" : "border-[#403426] bg-[#100d0a] text-[#a99b82]"}`}>{checked ? "✓ " : ""}{label}</button>;
                    })}
                  </div>
                </div>
                <button className={`${goldButton} mt-3 w-full`} disabled={busy || editHitPoints.trim() === "" || editTemporaryHitPoints.trim() === ""} onClick={() => void saveCombatantState()}>Сохранить состояние</button>
                <p className="mt-2 text-[10px] leading-relaxed text-[#8f8068]">Изменения записываются атомарно и попадают в журнал событий. Доступно только мастеру.</p>
              </div>}
              {isMaster && campaignCharacters.length > 0 && <div className={`${panel} p-4`}>
                <h4 className="mb-3 font-semibold text-[#e4d3ad]">Персонажи кампании</h4>
                <select value={characterId} onChange={(e) => setCharacterId(e.target.value)} aria-label="Выбрать персонажа кампании" className="mb-3 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]">
                  <option value="">Выбери персонажа…</option>
                  {campaignCharacters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
                </select>
                <button className={`${quietButton} w-full`} disabled={busy || !characterId} onClick={() => setPlacementMode({ kind: "character", characterId })}>Выбрать клетку для персонажа</button>
                <p className="mt-2 text-[11px] leading-relaxed text-[#8f8068]">После нажатия выбери свободную клетку на карте.</p>
              </div>}
              {isMaster && <div className={`${panel} p-4`}>
                <h4 className="mb-3 font-semibold text-[#e4d3ad]">Добавить участника</h4>
                <input value={combatantName} onChange={(e) => setCombatantName(e.target.value)} aria-label="Имя участника" className="mb-2 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2] outline-none focus:border-[#b18a37]" />
                <div className="mb-3 flex gap-2"><button className={`flex-1 rounded-lg border px-2 py-2 text-xs ${combatantKind === "monster" ? "border-[#a54c3b] bg-[#451d18] text-red-100" : "border-[#514333] text-[#b9aa8e]"}`} onClick={() => setCombatantKind("monster")}>Монстр</button><button className={`flex-1 rounded-lg border px-2 py-2 text-xs ${combatantKind === "npc" ? "border-[#a98a40] bg-[#3a2d17] text-[#f2dfad]" : "border-[#514333] text-[#b9aa8e]"}`} onClick={() => setCombatantKind("npc")}>NPC</button></div>
                {combatantKind === "npc" && <label className="mb-3 block text-xs text-[#b9aa8e]">Сторона NPC<select value={npcCombatSide} onChange={(e) => setNpcCombatSide(e.target.value as "enemy" | "ally" | "neutral")} className="mt-1 w-full rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2]"><option value="enemy">Враг</option><option value="ally">Союзник</option><option value="neutral">Нейтрал</option></select></label>}
                <button className={`${goldButton} w-full`} disabled={busy} onClick={() => setPlacementMode({ kind: "npc" })}>Выбрать клетку для NPC / монстра</button>
                <p className="mt-2 text-[11px] leading-relaxed text-[#8f8068]">После нажатия выбери свободную клетку на карте.</p>
              </div>}

            </aside>
          </div>

          <div className={`${panel} p-4`}><h4 className="mb-3 font-semibold text-[#e4d3ad]">Журнал событий</h4>{game.recentEvents.length === 0 ? <p className="text-sm text-[#96876f]">Событий пока нет. Действия появятся здесь после начала игры.</p> : <div className="max-h-48 space-y-2 overflow-auto">{game.recentEvents.slice().reverse().map((event) => <div key={event.id} className="flex flex-wrap justify-between gap-2 border-b border-[#342a1d] pb-2 text-xs"><span className="text-[#d7c6a3]">{event.event_type.replaceAll("_", " ")}</span><span className="text-[#897b64]">{new Date(event.created_at).toLocaleString()}</span></div>)}</div>}</div>
          <GameMasterChat
            key={game.session.id}
            sessionId={game.session.id}
          />
        </div>
      )}
      {loading && <p className="text-center text-xs text-[#9d8e75]">Синхронизация с игровым сервером…</p>}
    </section>
  );
}
