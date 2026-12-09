-- El color de cada administración en el mapa (9/12): con él se pintan sus garitas.
ALTER TABLE "Administracion" ADD COLUMN "color" TEXT;

-- Las que ya existen reciben uno cada una, en el orden en que están en la lista. De acá en más el
-- color es de la administración: moverla en la lista no se lo cambia. (La lista de colores es la de
-- src/lib/administracion-color.ts; si hubiera más de ocho, se repite desde el principio.)
UPDATE "Administracion" a SET "color" = (ARRAY['#3b82f6','#f97316','#bef264','#1e3a8a','#d6b98c','#7dd3fc','#c2410c','#451a03'])[((n.fila - 1) % 8) + 1]
FROM (SELECT "id", ROW_NUMBER() OVER (ORDER BY "orden" ASC, "nombre" ASC) AS fila FROM "Administracion") n
WHERE a."id" = n."id";
