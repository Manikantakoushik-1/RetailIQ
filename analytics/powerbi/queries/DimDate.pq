let
    Data = LoadCsv("DimDate", {
        {"day", type date},
        {"year", Int64.Type},
        {"month", Int64.Type},
        {"month_label", type text}
    })
in
    Data
