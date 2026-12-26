ALTER TABLE `OperationCategoryTemplate`
  ADD COLUMN `parentId` INTEGER NULL,
  ADD INDEX `OperationCategoryTemplate_parentId_idx` (`parentId`),
  ADD CONSTRAINT `OperationCategoryTemplate_parentId_fkey`
    FOREIGN KEY (`parentId`) REFERENCES `OperationCategoryTemplate` (`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- MySQL treats NULLs as distinct in unique indexes. Normalize roots to zero
-- in the index expression while keeping the parent relation nullable.
ALTER TABLE `OperationCategory`
  ADD COLUMN `parentId` INTEGER NULL,
  ADD COLUMN `emoji` VARCHAR(64) CHARACTER SET utf8mb4 NULL,
  DROP INDEX `OperationCategory_userId_name_key`,
  ADD UNIQUE INDEX `OperationCategory_location_name_key` (`userId`, (COALESCE(`parentId`, 0)), `name`),
  ADD INDEX `OperationCategory_parentId_userId_idx` (`parentId`, `userId`),
  ADD CONSTRAINT `OperationCategory_parentId_userId_fkey`
    FOREIGN KEY (`parentId`, `userId`) REFERENCES `OperationCategory` (`id`, `userId`)
    ON DELETE RESTRICT ON UPDATE CASCADE;

START TRANSACTION;

-- Alimentation already has a template; Logement and Santé use their existing
-- fixed-charge templates. The changes to templates leave personal settings intact.
UPDATE `OperationCategoryTemplate`
SET `icon` = 'solid:utensils', `updatedAt` = CURRENT_TIMESTAMP(0)
WHERE `code` = 'ALIMENTATION' AND `icon` IS NULL;

INSERT INTO `OperationCategoryTemplate` (`code`, `name`, `icon`, `sortOrder`, `updatedAt`)
VALUES
  ('TRANSPORT', 'Transport', 'solid:car', 310, CURRENT_TIMESTAMP(0)),
  ('LOISIRS', 'Loisirs', 'solid:film', 320, CURRENT_TIMESTAMP(0)),
  ('REVENUS', 'Revenus', 'solid:wallet', 330, CURRENT_TIMESTAMP(0))
ON DUPLICATE KEY UPDATE `id` = `id`;

INSERT INTO `OperationCategoryTemplate` (`code`, `name`, `icon`, `sortOrder`, `parentId`, `updatedAt`)
SELECT child.code, child.name, child.icon, child.sortOrder, parent.id, CURRENT_TIMESTAMP(0)
FROM (
  SELECT 'FIXED_CHARGE_01' AS parentCode, 'HOUSING_RENT' AS code, 'Loyer' AS name, 'solid:key' AS icon, 10 AS sortOrder
  UNION ALL SELECT 'FIXED_CHARGE_01', 'HOUSING_POWER', 'Électricité', 'solid:bolt', 20
  UNION ALL SELECT 'FIXED_CHARGE_01', 'HOUSING_WATER', 'Eau', 'solid:droplet', 30
  UNION ALL SELECT 'FIXED_CHARGE_01', 'HOUSING_INSURANCE', 'Assurance habitation', 'solid:house-chimney', 40
  UNION ALL SELECT 'ALIMENTATION', 'FOOD_GROCERIES', 'Courses', 'solid:cart-shopping', 10
  UNION ALL SELECT 'ALIMENTATION', 'FOOD_RESTAURANTS', 'Restaurants', 'solid:burger', 20
  UNION ALL SELECT 'ALIMENTATION', 'FOOD_DELIVERY', 'Livraisons', 'solid:motorcycle', 30
  UNION ALL SELECT 'TRANSPORT', 'TRANSPORT_FUEL', 'Carburant', 'solid:gas-pump', 10
  UNION ALL SELECT 'TRANSPORT', 'TRANSPORT_PUBLIC', 'Transports en commun', 'solid:bus', 20
  UNION ALL SELECT 'TRANSPORT', 'TRANSPORT_INSURANCE', 'Assurance auto', 'solid:shield-halved', 30
  UNION ALL SELECT 'TRANSPORT', 'TRANSPORT_MAINTENANCE', 'Entretien', 'solid:screwdriver-wrench', 40
  UNION ALL SELECT 'FIXED_CHARGE_06', 'HEALTH_CONSULTATION', 'Consultations', 'solid:stethoscope', 10
  UNION ALL SELECT 'FIXED_CHARGE_06', 'HEALTH_PHARMACY', 'Pharmacie', 'solid:pills', 20
  UNION ALL SELECT 'FIXED_CHARGE_06', 'HEALTH_INSURANCE', 'Mutuelle', 'solid:shield-heart', 30
  UNION ALL SELECT 'LOISIRS', 'LEISURE_OUTINGS', 'Sorties', 'solid:ticket', 10
  UNION ALL SELECT 'LOISIRS', 'LEISURE_SPORT', 'Sport', 'solid:dumbbell', 20
  UNION ALL SELECT 'LOISIRS', 'LEISURE_SUBSCRIPTIONS', 'Abonnements', 'solid:repeat', 30
  UNION ALL SELECT 'LOISIRS', 'LEISURE_HOLIDAY', 'Vacances', 'solid:umbrella-beach', 40
  UNION ALL SELECT 'REVENUS', 'INCOME_SALARY', 'Salaire', 'solid:money-check-dollar', 10
  UNION ALL SELECT 'REVENUS', 'INCOME_BONUS', 'Primes', 'solid:gift', 20
  UNION ALL SELECT 'REVENUS', 'INCOME_REFUNDS', 'Remboursements', 'solid:money-bill-transfer', 30
) AS child
JOIN `OperationCategoryTemplate` AS parent ON parent.code = child.parentCode
ON DUPLICATE KEY UPDATE `id` = `OperationCategoryTemplate`.`id`;

INSERT INTO `OperationCategory` (`name`, `color`, `icon`, `fixedKind`, `userId`, `templateId`, `updatedAt`)
SELECT root.name, root.color, root.icon, root.fixedKind, account.id, root.id, CURRENT_TIMESTAMP(0)
FROM `Utilisateur` AS account
CROSS JOIN `OperationCategoryTemplate` AS root
WHERE root.code IN ('FIXED_CHARGE_01', 'ALIMENTATION', 'TRANSPORT', 'FIXED_CHARGE_06', 'LOISIRS', 'REVENUS')
ON DUPLICATE KEY UPDATE `id` = `OperationCategory`.`id`;

INSERT INTO `OperationCategory` (`name`, `color`, `icon`, `fixedKind`, `userId`, `templateId`, `parentId`, `updatedAt`)
SELECT child.name, child.color, child.icon, child.fixedKind, parent.userId, child.id, parent.id, CURRENT_TIMESTAMP(0)
FROM `OperationCategoryTemplate` AS child
JOIN `OperationCategoryTemplate` AS root ON root.id = child.parentId
JOIN `OperationCategory` AS parent ON parent.name = root.name AND parent.parentId IS NULL
WHERE child.active AND root.active
ON DUPLICATE KEY UPDATE `id` = `OperationCategory`.`id`;

COMMIT;
