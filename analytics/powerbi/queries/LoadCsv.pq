(name as text, schema as list) as table =>
let
    Raw = Csv.Document(File.Contents(SnapshotFolder & "\" & name & ".csv"),
        [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),
    Headers = Table.PromoteHeaders(Raw, [PromoteAllScalars=true]),
    Expected = List.Transform(schema, each _{0}),
    Checked = if Table.ColumnNames(Headers) = Expected then Headers else
        error "Snapshot schema mismatch: " & name,
    Nullable = Table.ReplaceValue(Checked, "", null, Replacer.ReplaceValue, Expected),
    Typed = Table.TransformColumnTypes(Nullable, schema, "en-US")
in
    Typed
