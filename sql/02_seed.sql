INSERT INTO locations (id, name, province, lat, lng, type, elevation, area_km2, difficulty, best_hours, description, tips, images)
VALUES
    ('loc_beidaihe', '北戴河', '河北', 39.8220, 119.5180, 'migrant', 10, 70.50, '入门', '05:00–08:30', '春秋迁徙通道，猛禽与小型鸣禽丰富。', ARRAY['清晨逆光少，优先占位。', '风大时注意云台稳定。'], ARRAY[]::TEXT[]),
    ('loc_poyang', '鄱阳湖', '江西', 29.1200, 116.2200, 'wetland', 18, 4125.00, '中级', '06:00–09:00', '越冬水鸟热点，涉禽与游禽种类丰富。', ARRAY['建议穿涉水靴。', '关注水位变化。'], ARRAY[]::TEXT[]),
    ('loc_yancheng', '盐城湿地', '江苏', 33.4200, 120.1800, 'wetland', 5, 2470.00, '中级', '05:30–08:30', '沿海滩涂鸟类密集，候鸟季观测窗口长。', ARRAY['长焦优先 500mm+。'], ARRAY[]::TEXT[]),
    ('loc_xishuangbanna', '西双版纳', '云南', 21.9800, 100.8000, 'resident', 620, 19500.00, '进阶', '06:00–10:00', '常年可拍热带林鸟，种类多、识别难度高。', ARRAY['建议带录音笔辅助辨声。'], ARRAY[]::TEXT[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO birds (id, name_zh, name_latin, category, rarity, icon_url, description)
VALUES
    ('bird_red_crowned_crane', '丹顶鹤', 'Grus japonensis', '涉禽', 'endangered', NULL, '大型涉禽，常见于湿地与滩涂越冬地。'),
    ('bird_om', '东方白鹳', 'Ciconia boyciana', '涉禽', 'endangered', NULL, '大型涉禽，繁殖与迁徙季活动明显。'),
    ('bird_amur_falcon', '红脚隼', 'Falco amurensis', '猛禽', 'rare', NULL, '中小型猛禽，迁徙季可见群体活动。'),
    ('bird_great_crested_grebe', '凤头䴙䴘', 'Podiceps cristatus', '游禽', 'common', NULL, '常见游禽，开阔水域可见。'),
    ('bird_japanese_paradise_flycatcher', '寿带', 'Terpsiphone atrocaudata', '鸣禽', 'rare', NULL, '林地鸣禽，繁殖期雄鸟尾羽显著。')
ON CONFLICT (id) DO NOTHING;

INSERT INTO sightings (location_id, bird_id, month, probability, source, notes)
VALUES
    ('loc_beidaihe', 'bird_amur_falcon', 4, 0.760, 'official', '春季过境，上午热气流后活动增多'),
    ('loc_beidaihe', 'bird_amur_falcon', 5, 0.620, 'official', '迁徙尾段，数量下降'),
    ('loc_beidaihe', 'bird_om', 4, 0.410, 'official', '湿地与开阔滩涂可见'),
    ('loc_poyang', 'bird_red_crowned_crane', 1, 0.720, 'official', '越冬期稳定可见'),
    ('loc_poyang', 'bird_red_crowned_crane', 2, 0.650, 'official', '越冬后期活动频繁'),
    ('loc_poyang', 'bird_om', 3, 0.570, 'official', '迁徙中转可见'),
    ('loc_yancheng', 'bird_red_crowned_crane', 12, 0.690, 'official', '冬季稳定活动'),
    ('loc_yancheng', 'bird_great_crested_grebe', 4, 0.780, 'official', '开阔水域活动明显'),
    ('loc_xishuangbanna', 'bird_japanese_paradise_flycatcher', 4, 0.530, 'official', '繁殖季林缘可见')
ON CONFLICT (location_id, bird_id, month, source) DO NOTHING;
