import { z } from 'zod';

export const A2UI_PROTOCOL_VERSION = '1.0' as const;
export const ANALYTICS_CATALOG_ID =
  'https://local.chat-with-db/catalogs/analytics/v1/catalog.json' as const;

// RFC 6901 JSON Pointer binding used in A2UI v1.0 ("@path")
export const PathRefSchema = z.object({
  '@path': z.string().min(1),
});
export type PathRef = z.infer<typeof PathRefSchema>;

// A2UI v1.0 client-side function expression ("@call")
export const CallRefSchema = z.object({
  '@call': z.string().min(1),
  args: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
});

export const VisibilityExprSchema = z.union([z.boolean(), PathRefSchema, CallRefSchema]);

export const DynamicStringSchema = z.union([z.string(), PathRefSchema]);
export const DynamicNumberSchema = z.union([z.number(), PathRefSchema]);
export const DynamicBooleanSchema = z.union([z.boolean(), PathRefSchema]);

export type DynamicValue<T> = T | PathRef;

export const ValueFormatSchema = z.enum([
  'text',
  'number',
  'compact',
  'currency',
  'currency_cents',
  'percent',
  'percent_ratio',
  'date',
  'datetime',
  'boolean',
  'badge',
  'mono',
]);
export type ValueFormat = z.infer<typeof ValueFormatSchema>;

export const ActionSchema = z.object({
  name: z.string().min(1),
  label: z.string().optional(),
  prompt: z.string().optional(),
  context: z.record(z.string(), z.unknown()).optional(),
});
export type A2uiActionSpec = z.infer<typeof ActionSchema>;

export const ChartSeriesSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  color: z.string().optional(),
  type: z.enum(['bar', 'line', 'area']).optional(),
  format: ValueFormatSchema.optional(),
  yAxis: z.enum(['left', 'right']).optional(),
});
export type ChartSeries = z.infer<typeof ChartSeriesSchema>;

export const TableColumnSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  format: ValueFormatSchema.optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
});
export type TableColumn = z.infer<typeof TableColumnSchema>;

export const FilterOptionSchema = z.object({
  label: z.string().min(1),
  value: z.string(),
});

// Flat A2UI component definitions (referencing children by ID)
const BaseComponentSchema = z.object({
  id: z.string().min(1),
  visible: VisibilityExprSchema.optional(),
});

export const ColumnComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Column'),
  children: z.array(z.string()).default([]),
  gap: z.enum(['none', 'xs', 'sm', 'md', 'lg']).optional(),
});

export const RowComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Row'),
  children: z.array(z.string()).default([]),
  gap: z.enum(['none', 'xs', 'sm', 'md', 'lg']).optional(),
  align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  justify: z.enum(['start', 'center', 'end', 'between']).optional(),
  wrap: z.boolean().optional(),
});

export const GridComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Grid'),
  children: z.array(z.string()).default([]),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(2),
  gap: z.enum(['sm', 'md', 'lg']).optional(),
});

export const CardComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Card'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  badge: DynamicStringSchema.optional(),
  children: z.array(z.string()).default([]),
});

export const TabsComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Tabs'),
  defaultTabId: z.string().optional(),
  tabs: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        childId: z.string().min(1),
      }),
    )
    .min(1),
});

export const HeadingComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Heading'),
  text: DynamicStringSchema,
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
});

export const MarkdownTextComponentSchema = BaseComponentSchema.extend({
  component: z.literal('MarkdownText'),
  text: DynamicStringSchema,
});

export const BadgeComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Badge'),
  text: DynamicStringSchema,
  variant: z
    .enum(['default', 'secondary', 'outline', 'destructive', 'success', 'warning'])
    .optional(),
});

export const AlertComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Alert'),
  title: DynamicStringSchema,
  message: DynamicStringSchema,
  variant: z.enum(['default', 'info', 'warning', 'destructive', 'success']).optional(),
  action: ActionSchema.optional(),
});

export const SeparatorComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Separator'),
});

export const KpiGridComponentSchema = BaseComponentSchema.extend({
  component: z.literal('KpiGrid'),
  children: z.array(z.string()).default([]),
  columns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
});

export const KpiCardComponentSchema = BaseComponentSchema.extend({
  component: z.literal('KpiCard'),
  metric: z
    .object({
      operation: z.enum(['count', 'sum', 'average']),
      column: z.string().optional(),
      dateKey: z.string().optional(),
    })
    .optional(),
  label: DynamicStringSchema,
  value: z.union([z.string(), z.number(), PathRefSchema]),
  format: ValueFormatSchema.optional(),
  currency: z.string().optional(),
  delta: z.union([z.string(), z.number(), PathRefSchema]).optional(),
  deltaLabel: DynamicStringSchema.optional(),
  trend: z.enum(['up', 'down', 'neutral']).optional(),
  sparklinePath: z.string().optional(),
  sparklineKey: z.string().optional(),
  hint: DynamicStringSchema.optional(),
  action: ActionSchema.optional(),
});

export const ChartComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Chart'),
  chartType: z.enum([
    'bar',
    'stacked_bar',
    'horizontal_bar',
    'stacked_horizontal_bar',
    'line',
    'area',
    'stacked_area',
    'pie',
    'donut',
    'scatter',
    'composed',
  ]),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  xKey: z.string().min(1),
  series: z.array(ChartSeriesSchema).min(1),
  xFormat: ValueFormatSchema.optional(),
  yFormat: ValueFormatSchema.optional(),
  height: z.number().int().min(180).max(520).optional(),
  showLegend: z.boolean().optional(),
  showGrid: z.boolean().optional(),
  clickAction: ActionSchema.optional(),
});

export const DataTableComponentSchema = BaseComponentSchema.extend({
  component: z.literal('DataTable'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  columns: z.array(TableColumnSchema).min(1),
  pageSize: z.number().int().min(5).max(100).optional(),
  searchable: z.boolean().optional(),
  exportable: z.boolean().optional(),
  rowClickAction: ActionSchema.optional(),
});

export const SqlInspectorComponentSchema = BaseComponentSchema.extend({
  component: z.literal('SqlInspector'),
  title: z.string().optional(),
  sql: DynamicStringSchema,
  executionMs: DynamicNumberSchema.optional(),
  rowCount: DynamicNumberSchema.optional(),
  truncated: DynamicBooleanSchema.optional(),
  tables: z.array(z.string()).optional(),
  defaultOpen: z.boolean().optional(),
  queryId: z.string().optional(),
});

export const FilterBarComponentSchema = BaseComponentSchema.extend({
  component: z.literal('FilterBar'),
  children: z.array(z.string()).default([]),
});

export const SelectFilterComponentSchema = BaseComponentSchema.extend({
  component: z.literal('SelectFilter'),
  label: z.string().optional(),
  valuePath: z.string().min(1),
  options: z.array(FilterOptionSchema).min(1),
  placeholder: z.string().optional(),
  action: ActionSchema.optional(),
});

export const SegmentedToggleComponentSchema = BaseComponentSchema.extend({
  component: z.literal('SegmentedToggle'),
  label: z.string().optional(),
  valuePath: z.string().min(1),
  options: z.array(FilterOptionSchema).min(2),
  action: ActionSchema.optional(),
});

export const SearchInputComponentSchema = BaseComponentSchema.extend({
  component: z.literal('SearchInput'),
  placeholder: z.string().optional(),
  valuePath: z.string().min(1),
  action: ActionSchema.optional(),
});

export const ButtonComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Button'),
  label: DynamicStringSchema,
  variant: z.enum(['default', 'secondary', 'outline', 'ghost', 'destructive']).optional(),
  action: ActionSchema,
});

export const FollowUpChipsComponentSchema = BaseComponentSchema.extend({
  component: z.literal('FollowUpChips'),
  title: z.string().optional(),
  items: z
    .array(
      z.object({
        label: z.string().min(1),
        prompt: z.string().min(1),
      }),
    )
    .min(1)
    .max(6),
});

export const EmptyStateComponentSchema = BaseComponentSchema.extend({
  component: z.literal('EmptyState'),
  title: DynamicStringSchema,
  description: DynamicStringSchema.optional(),
  action: ActionSchema.optional(),
});

export const AccordionComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Accordion'),
  type: z.enum(['single', 'multiple']).optional(),
  defaultOpenIds: z.array(z.string()).optional(),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        title: DynamicStringSchema,
        subtitle: DynamicStringSchema.optional(),
        content: DynamicStringSchema.optional(),
        childId: z.string().optional(),
      }),
    )
    .min(1),
});

export const SliderComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Slider'),
  label: DynamicStringSchema,
  valuePath: z.string().min(1),
  min: z.number(),
  max: z.number(),
  step: z.number().positive().optional(),
  unit: z.string().optional(),
  format: ValueFormatSchema.optional(),
  description: DynamicStringSchema.optional(),
  action: ActionSchema.optional(),
});

export const ProgressComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Progress'),
  label: DynamicStringSchema,
  value: DynamicNumberSchema,
  max: z.number().positive().optional(),
  format: ValueFormatSchema.optional(),
  hint: DynamicStringSchema.optional(),
  showPercent: z.boolean().optional(),
});

export const CheckboxComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Checkbox'),
  label: DynamicStringSchema,
  description: DynamicStringSchema.optional(),
  valuePath: z.string().min(1),
  action: ActionSchema.optional(),
});

export const RadioGroupComponentSchema = BaseComponentSchema.extend({
  component: z.literal('RadioGroup'),
  label: DynamicStringSchema.optional(),
  valuePath: z.string().min(1),
  options: z
    .array(
      z.object({
        value: z.string(),
        label: z.string().min(1),
        description: z.string().optional(),
      }),
    )
    .min(2),
  action: ActionSchema.optional(),
});

export const CardGridComponentSchema = BaseComponentSchema.extend({
  component: z.literal('CardGrid'),
  title: DynamicStringSchema.optional(),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  dataPath: z.string().optional(),
  titleKey: z.string().optional(),
  subtitleKey: z.string().optional(),
  valueKey: z.string().optional(),
  valueFormat: ValueFormatSchema.optional(),
  badgeKey: z.string().optional(),
  progressKey: z.string().optional(),
  cards: z
    .array(
      z.object({
        id: z.string().min(1),
        title: DynamicStringSchema,
        subtitle: DynamicStringSchema.optional(),
        value: z.union([z.string(), z.number(), PathRefSchema]).optional(),
        format: ValueFormatSchema.optional(),
        badge: DynamicStringSchema.optional(),
        progress: z.number().min(0).max(100).optional(),
        description: DynamicStringSchema.optional(),
        action: ActionSchema.optional(),
      }),
    )
    .optional(),
});

export const TimelineComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Timeline'),
  title: DynamicStringSchema.optional(),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        label: DynamicStringSchema,
        detail: DynamicStringSchema.optional(),
        meta: DynamicStringSchema.optional(),
        status: z.enum(['done', 'active', 'pending', 'warning']).optional(),
      }),
    )
    .min(1),
});

export const CodeBlockComponentSchema = BaseComponentSchema.extend({
  component: z.literal('CodeBlock'),
  title: DynamicStringSchema.optional(),
  language: z.string().optional(),
  code: DynamicStringSchema,
});

export const HeatmapComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Heatmap'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  rowKey: z.string().min(1),
  colKey: z.string().min(1),
  valueKey: z.string().min(1),
  valueFormat: ValueFormatSchema.optional(),
});

export const FunnelComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Funnel'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  stageKey: z.string().min(1),
  valueKey: z.string().min(1),
  valueFormat: ValueFormatSchema.optional(),
  showConversion: z.boolean().optional(),
});

export const PivotTableComponentSchema = BaseComponentSchema.extend({
  component: z.literal('PivotTable'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  rowKey: z.string().min(1),
  colKey: z.string().min(1),
  valueKey: z.string().min(1),
  agg: z.enum(['sum', 'avg', 'count']).optional(),
  valueFormat: ValueFormatSchema.optional(),
  showTotals: z.boolean().optional(),
});

export const TreemapComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Treemap'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  labelKey: z.string().min(1),
  valueKey: z.string().min(1),
  valueFormat: ValueFormatSchema.optional(),
  height: z.number().int().min(180).max(520).optional(),
});

export const HistogramComponentSchema = BaseComponentSchema.extend({
  component: z.literal('Histogram'),
  title: DynamicStringSchema.optional(),
  subtitle: DynamicStringSchema.optional(),
  dataPath: z.string().min(1),
  valueKey: z.string().min(1),
  bins: z.number().int().min(4).max(30).optional(),
  valueFormat: ValueFormatSchema.optional(),
  height: z.number().int().min(180).max(520).optional(),
});

export const MetricComparisonComponentSchema = BaseComponentSchema.extend({
  component: z.literal('MetricComparison'),
  label: DynamicStringSchema,
  currentLabel: DynamicStringSchema.optional(),
  currentValue: z.union([z.number(), PathRefSchema]),
  previousLabel: DynamicStringSchema.optional(),
  previousValue: z.union([z.number(), PathRefSchema]),
  format: ValueFormatSchema.optional(),
  currency: z.string().optional(),
});

export const A2uiComponentSchema = z.discriminatedUnion('component', [
  ColumnComponentSchema,
  RowComponentSchema,
  GridComponentSchema,
  CardComponentSchema,
  TabsComponentSchema,
  HeadingComponentSchema,
  MarkdownTextComponentSchema,
  BadgeComponentSchema,
  AlertComponentSchema,
  SeparatorComponentSchema,
  KpiGridComponentSchema,
  KpiCardComponentSchema,
  ChartComponentSchema,
  DataTableComponentSchema,
  SqlInspectorComponentSchema,
  FilterBarComponentSchema,
  SelectFilterComponentSchema,
  SegmentedToggleComponentSchema,
  SearchInputComponentSchema,
  ButtonComponentSchema,
  FollowUpChipsComponentSchema,
  EmptyStateComponentSchema,
  AccordionComponentSchema,
  SliderComponentSchema,
  ProgressComponentSchema,
  CheckboxComponentSchema,
  RadioGroupComponentSchema,
  CardGridComponentSchema,
  TimelineComponentSchema,
  CodeBlockComponentSchema,
  HeatmapComponentSchema,
  FunnelComponentSchema,
  PivotTableComponentSchema,
  TreemapComponentSchema,
  HistogramComponentSchema,
  MetricComparisonComponentSchema,
]);
export type A2uiComponent = z.infer<typeof A2uiComponentSchema>;

// A2UI v1.0 wire messages (Agent -> Renderer)
export const CreateSurfaceMessageSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION),
  createSurface: z.object({
    surfaceId: z.string().min(1),
    catalogId: z.string().min(1).default(ANALYTICS_CATALOG_ID),
    title: z.string().optional(),
  }),
});

export const UpdateComponentsMessageSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION),
  updateComponents: z.object({
    surfaceId: z.string().min(1),
    rootId: z.string().min(1).default('root'),
    components: z.array(A2uiComponentSchema).min(1),
  }),
});

export const UpdateDataModelMessageSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION),
  updateDataModel: z.object({
    surfaceId: z.string().min(1),
    path: z.string().optional(),
    dataModel: z.record(z.string(), z.unknown()),
  }),
});

export const DeleteSurfaceMessageSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION),
  deleteSurface: z.object({
    surfaceId: z.string().min(1),
  }),
});

export const A2uiServerMessageSchema = z.union([
  CreateSurfaceMessageSchema,
  UpdateComponentsMessageSchema,
  UpdateDataModelMessageSchema,
  DeleteSurfaceMessageSchema,
]);
export type A2uiServerMessage = z.infer<typeof A2uiServerMessageSchema>;

// A2UI v1.0 wire message (Renderer -> Agent)
export const A2uiClientActionSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION),
  action: z.object({
    surfaceId: z.string().min(1),
    name: z.string().min(1),
    sourceComponentId: z.string().min(1),
    context: z.record(z.string(), z.unknown()).default({}),
  }),
});
export type A2uiClientAction = z.infer<typeof A2uiClientActionSchema>;

// A2UI v1.0 Bidirectional RPC ("callAgentFunction" / "agentFunctionResponse")
export const A2uiAllowedCallerSchema = z.enum(['rendererOnly', 'agentOnly', 'rendererOrAgent']);
export type A2uiAllowedCaller = z.infer<typeof A2uiAllowedCallerSchema>;

export const A2uiRpcRequestSchema = z.object({
  version: z.literal(A2UI_PROTOCOL_VERSION).default(A2UI_PROTOCOL_VERSION),
  functionName: z.string().min(1),
  args: z.record(z.string(), z.unknown()).default({}),
  caller: z.enum(['renderer', 'agent']).default('renderer'),
});
export type A2uiRpcRequest = z.infer<typeof A2uiRpcRequestSchema>;

// Helper surface snapshot stored in Postgres & React state
export interface A2uiSurfaceSnapshot {
  surfaceId: string;
  catalogId: string;
  rootId: string;
  title?: string;
  components: A2uiComponent[];
  dataModel: Record<string, unknown>;
  messages: A2uiServerMessage[];
  isPinned?: boolean;
}
