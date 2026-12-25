let
    Data = LoadCsv("DimCustomer", {
        {"customer_id", type text}
    })
in
    Data
