-- Trecho da pai que comprova que a alteração já está no texto consolidado.

ALTER TABLE catalog_act_links
  ADD COLUMN evidence_quote text,
  ADD COLUMN evidence_page integer;
