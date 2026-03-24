-- External API integration core tables (yuji-api-spec P0).

CREATE TABLE IF NOT EXISTS species_mapping (
    scientific_name TEXT PRIMARY KEY,
    bird_id TEXT UNIQUE REFERENCES birds(id) ON DELETE SET NULL,
    ebird_code TEXT,
    avibase_id TEXT,
    inat_taxon_id BIGINT,
    xeno_taxon TEXT,
    name_zh TEXT,
    name_en TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_species_mapping_ebird_code ON species_mapping(ebird_code);
CREATE INDEX IF NOT EXISTS idx_species_mapping_avibase_id ON species_mapping(avibase_id);
CREATE INDEX IF NOT EXISTS idx_species_mapping_inat_taxon_id ON species_mapping(inat_taxon_id);

CREATE TABLE IF NOT EXISTS species_mapping_conflicts (
    scientific_name TEXT NOT NULL REFERENCES species_mapping(scientific_name) ON DELETE CASCADE,
    bird_id TEXT NOT NULL REFERENCES birds(id) ON DELETE CASCADE,
    canonical_bird_id TEXT REFERENCES birds(id) ON DELETE SET NULL,
    reason TEXT NOT NULL DEFAULT 'duplicate_scientific_name',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (scientific_name, bird_id)
);

CREATE INDEX IF NOT EXISTS idx_species_mapping_conflicts_bird_id
    ON species_mapping_conflicts(bird_id);
CREATE INDEX IF NOT EXISTS idx_species_mapping_conflicts_canonical
    ON species_mapping_conflicts(canonical_bird_id);

CREATE TABLE IF NOT EXISTS bird_taxonomy (
    bird_id TEXT PRIMARY KEY REFERENCES birds(id) ON DELETE CASCADE,
    order_name_zh TEXT,
    order_name_en TEXT,
    family_name_zh TEXT,
    family_name_en TEXT,
    source TEXT NOT NULL DEFAULT 'mixed',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS distribution_grid (
    bird_id TEXT NOT NULL REFERENCES birds(id) ON DELETE CASCADE,
    month SMALLINT NOT NULL CHECK (month >= 1 AND month <= 12),
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    grid_size_deg NUMERIC(3, 1) NOT NULL DEFAULT 0.5,
    obs_count INTEGER NOT NULL CHECK (obs_count >= 0),
    source TEXT NOT NULL DEFAULT 'ebird',
    PRIMARY KEY (bird_id, month, lat, lng, source)
);

CREATE INDEX IF NOT EXISTS idx_distribution_grid_bird_month ON distribution_grid(bird_id, month);

CREATE TABLE IF NOT EXISTS external_asset_cache (
    bird_id TEXT NOT NULL REFERENCES birds(id) ON DELETE CASCADE,
    asset_type TEXT NOT NULL CHECK (asset_type IN ('photo', 'audio')),
    source TEXT NOT NULL,
    payload JSONB NOT NULL,
    expires_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (bird_id, asset_type, source)
);

CREATE INDEX IF NOT EXISTS idx_external_asset_cache_expiry
    ON external_asset_cache(asset_type, source, expires_at);
