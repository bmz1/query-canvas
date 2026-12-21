import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import type { SurfaceRecord } from '@/lib/types';

export function ProtocolTab({ activeSurface }: { activeSurface: SurfaceRecord | null }) {
  if (!activeSurface) {
    return (
      <div className="p-3.5 text-xs text-muted-foreground text-center py-12 px-4">
        Select <strong className="text-foreground">Protocol</strong> on a generated dashboard to
        inspect its A2UI v1.0 message frames.
      </div>
    );
  }

  return (
    <div className="p-3.5 space-y-3">
      <Tabs defaultValue="messages">
        <TabsList className="w-full">
          <TabsTrigger value="messages" className="flex-1">
            Frames ({activeSurface.messages.length})
          </TabsTrigger>
          <TabsTrigger value="model" className="flex-1">
            dataModel
          </TabsTrigger>
        </TabsList>
        <TabsContent value="messages" className="space-y-3 mt-3">
          {activeSurface.messages.map((msg, i) => {
            let kind = 'deleteSurface';
            if ('createSurface' in msg) kind = 'createSurface';
            else if ('updateComponents' in msg) kind = 'updateComponents';
            else if ('updateDataModel' in msg) kind = 'updateDataModel';
            return (
              <div key={i} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono font-medium text-foreground">{kind}</span>
                  <span className="text-muted-foreground font-mono">v{msg.version}</span>
                </div>
                <pre className="rounded-lg bg-muted/50 p-2.5 text-[10.5px] font-mono overflow-x-auto max-h-56 leading-relaxed text-muted-foreground">
                  {JSON.stringify(msg, null, 2)}
                </pre>
              </div>
            );
          })}
        </TabsContent>
        <TabsContent value="model" className="mt-3">
          <pre className="rounded-lg bg-muted/50 p-2.5 text-[10.5px] font-mono overflow-x-auto max-h-[68vh] leading-relaxed text-muted-foreground">
            {JSON.stringify(activeSurface.dataModel, null, 2)}
          </pre>
        </TabsContent>
      </Tabs>
    </div>
  );
}
