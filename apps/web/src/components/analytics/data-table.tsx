import { useState } from 'react'
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { InputField, SelectField } from '@/components/ui/forms'
import { EmptyState } from '@/components/ui/feedback'

export function DataTable<T>({
  rows,
  columns,
  getRowId,
  title,
}: {
  rows: T[]
  columns: ColumnDef<T>[]
  getRowId: (row: T) => string
  title: string
}) {
  const [sorting, setSorting] = useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 5 })
  const table = useReactTable({
    data: rows,
    columns,
    getRowId,
    state: { sorting, globalFilter, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    globalFilterFn: 'includesString',
    enableMultiSort: false,
    autoResetPageIndex: true,
  })
  const count = table.getFilteredRowModel().rows.length
  const pages = table.getPageCount()
  return (
    <Card className="riq-data-table">
      <h2>{title}</h2>
      <p className="riq-analytics-muted">
        Table search affects only this table, not the KPI cards or charts.
      </p>
      <div className="riq-table-tools">
        <InputField
          label="Search orders"
          value={globalFilter}
          placeholder="Order, customer, country or month"
          onChange={(e) => {
            setGlobalFilter(e.target.value)
            table.setPageIndex(0)
          }}
        />
        <SelectField
          label="Rows per page"
          value={String(pagination.pageSize)}
          onChange={(e) => setPagination({ pageIndex: 0, pageSize: Number(e.target.value) })}
        >
          {[5, 10, 20].map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </SelectField>
      </div>
      <div
        className="riq-table-scroll"
        role="region"
        aria-label={`${title} scroll area`}
        tabIndex={0}
      >
        <table>
          <caption>{title} — fictional demo records</caption>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const sort = header.column.getIsSorted()
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined
                      }
                    >
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <button type="button" onClick={header.column.getToggleSortingHandler()}>
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <span aria-hidden="true">
                            {sort === 'asc' ? ' ↑' : sort === 'desc' ? ' ↓' : ' ↕'}
                          </span>
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!count && (
        <EmptyState
          title="No matching orders"
          description="Change the filters or clear the table search."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setGlobalFilter('')
                table.setPageIndex(0)
              }}
            >
              Clear table search
            </Button>
          }
        />
      )}
      <div className="riq-table-footer">
        <span role="status">
          {count} matching orders · Page {count ? pagination.pageIndex + 1 : 0} of {pages}
        </span>
        <div>
          <Button
            variant="outline"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            Next
          </Button>
        </div>
      </div>
    </Card>
  )
}
