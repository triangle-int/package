-- Building cells go one H3 level smaller (resolution 9 -> 10).
-- Every stored cell becomes its centre child: same centre point, so buildings
-- stay exactly where they are, and still one per cell. H3 index layout: the
-- resolution sits in bits 52-55, the resolution-10 digit in bits 15-17
-- (0 = centre child). Players' public spot uses the resolution-9 parent, so it
-- doesn't move either.
UPDATE "entity"
SET "cell" = (("cell" & ~(15::bigint << 52)) | (10::bigint << 52)) & ~(7::bigint << 15)
WHERE (("cell" >> 52) & 15) = 9;
