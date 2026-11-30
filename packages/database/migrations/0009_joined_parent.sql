-- A filha que entrou no chat por causa da pai. Sai junto com essa pai.

ALTER TABLE catalog_acts
  ADD COLUMN joined_parent_source text,
  ADD COLUMN joined_parent_external_id integer;
