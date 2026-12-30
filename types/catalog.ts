export interface CatalogName {
  id: string;
  race_name: string;
  name: string;
  locale?: string;
}

export interface CatalogTitle {
  id: string;
  title: string;
  locale?: string;
}

export interface CatalogDescription {
  id: string;
  entity_type: "location" | "faction" | "npc";
  text: string;
  locale?: string;
}

export interface CatalogTrait {
  id: string;
  type: string;
  name: string;
  tags?: string[];
  description?: string | null;
}

export interface CatalogPools {
  names: CatalogName[];
  titles: CatalogTitle[];
  descriptions: CatalogDescription[];
  traits: CatalogTrait[];
}

export interface CampaignOption {
  id: string;
  title: string;
  share_code: string;
}

export type LibraryItemType =
  | "name"
  | "npc"
  | "location"
  | "item"
  | "campaign"
  | "faction";

export interface LibraryItem {
  id: string;
  type: LibraryItemType;
  name: string;
  data: Record<string, unknown>;
  tags?: string[];
  created_at?: string;
}
