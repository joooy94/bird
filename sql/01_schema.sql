CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS locations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    province TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('migrant', 'resident', 'wetland')),
    elevation INTEGER,
    area_km2 NUMERIC(10, 2),
    difficulty TEXT NOT NULL CHECK (difficulty IN ('入门', '中级', '进阶')),
    best_hours TEXT,
    description TEXT,
    tips TEXT[] NOT NULL DEFAULT '{}',
    images TEXT[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS birds (
    id TEXT PRIMARY KEY,
    name_zh TEXT NOT NULL,
    name_latin TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('猛禽', '涉禽', '鸣禽', '游禽', '走禽')),
    rarity TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'endangered')),
    icon_url TEXT,
    description TEXT
);

CREATE TABLE IF NOT EXISTS sightings (
    location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    bird_id TEXT NOT NULL REFERENCES birds(id) ON DELETE CASCADE,
    month SMALLINT NOT NULL CHECK (month >= 1 AND month <= 12),
    probability NUMERIC(4, 3) NOT NULL CHECK (probability >= 0 AND probability <= 1),
    source TEXT NOT NULL DEFAULT 'official' CHECK (source IN ('official', 'ugc')),
    notes TEXT,
    PRIMARY KEY (location_id, bird_id, month, source)
);

CREATE INDEX IF NOT EXISTS idx_sightings_month ON sightings(month);
CREATE INDEX IF NOT EXISTS idx_sightings_location_month ON sightings(location_id, month);
CREATE INDEX IF NOT EXISTS idx_sightings_bird_month ON sightings(bird_id, month);
CREATE INDEX IF NOT EXISTS idx_locations_type ON locations(type);

-- RAG 预留表：当前版本不接入检索链路，仅保留结构。
CREATE TABLE IF NOT EXISTS rag_chunks (
    id BIGSERIAL PRIMARY KEY,
    content TEXT NOT NULL,
    source_title TEXT,
    source_url TEXT,
    doc_type TEXT,
    bird_ids TEXT[] NOT NULL DEFAULT '{}',
    location_ids TEXT[] NOT NULL DEFAULT '{}',
    embedding VECTOR(1536),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
