import { useId } from "react";
import { TabColorPicker } from "@/components/layout/tabs/tab-appearance-menu";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
} from "@/lib/projects/project-model";

export interface ProjectFieldsValue {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}

/** A project's name, colour and description. */
export function ProjectFields(props: {
  readonly value: ProjectFieldsValue;
  readonly readOnly: boolean;
  readonly onChange: (value: ProjectFieldsValue) => void;
}) {
  const nameId = useId();
  const descriptionId = useId();
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          maxLength={PROJECT_NAME_MAX_LENGTH}
          readOnly={props.readOnly}
          value={props.value.name}
          onChange={(event) =>
            props.onChange({ ...props.value, name: event.target.value })
          }
        />
      </div>
      <div className="space-y-1.5">
        <Label>Color</Label>
        {props.readOnly ? (
          <OrganizationDot color={props.value.color} />
        ) : (
          <TabColorPicker
            menu={false}
            customColorLabel="Custom project color"
            color={props.value.color}
            onChange={(color) => props.onChange({ ...props.value, color })}
          />
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={descriptionId}>Description</Label>
        <Textarea
          id={descriptionId}
          maxLength={PROJECT_DESCRIPTION_MAX_LENGTH}
          readOnly={props.readOnly}
          value={props.value.description}
          onChange={(event) =>
            props.onChange({ ...props.value, description: event.target.value })
          }
        />
      </div>
    </div>
  );
}
