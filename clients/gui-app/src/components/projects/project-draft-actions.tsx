import { Button } from "@/components/ui/button";

export function ProjectDraftActions(props: {
  readonly dirty: boolean;
  readonly canSave: boolean;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
}) {
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        size="sm"
        disabled={!props.dirty || !props.canSave}
        onClick={props.onSave}
      >
        Save
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!props.dirty}
        onClick={props.onDiscard}
      >
        Discard
      </Button>
    </div>
  );
}
