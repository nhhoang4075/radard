/** Add or edit a source, in the right panel. The server validates; the error names the field. */
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { strings } from "../../lib/strings.vi.ts";
import { Button, CheckRow, Field, Select, Textarea } from "../../ui/index.ts";
import { buildConfig, CONFIG_FIELDS, type ConfigField, configValues } from "./source-view.ts";
import { SourcesError, sourcesClient } from "./sources-client.ts";
import type { Source } from "./types.ts";

const t = strings.sources;
const TAGS = ["", "story", "show_hn", "ask_hn"] as const;
export const kindName = (kind: string): string => t.kinds[kind as keyof typeof t.kinds] ?? kind;
const fieldName = (key: string): string => t.fields[key as keyof typeof t.fields] ?? key;

export function errorText(e: unknown): string {
  if (!(e instanceof SourcesError)) return t.errors.failed;
  if (e.field) return t.errors.field(fieldName(e.field.split(".").pop() ?? e.field));
  return t.errors[e.code as "name_taken"] ?? t.errors.failed;
}

function ConfigInput({
  field,
  value,
  onChange,
}: {
  field: ConfigField;
  value: string;
  onChange(v: string): void;
}) {
  const label = fieldName(field.key);
  if (field.type === "tag") {
    return (
      <Select
        label={label}
        value={value as (typeof TAGS)[number]}
        options={TAGS.map((v) => ({ value: v, label: t.tags[v || "default"] }))}
        onChange={onChange}
      />
    );
  }
  return field.type === "list" ? (
    <Textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
  ) : (
    <Field
      aria-label={label}
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function SourceForm({
  source,
  kinds,
  onSaved,
  onCancel,
}: {
  /** Absent when adding. */
  source?: Source;
  kinds: string[];
  onSaved(s: Source): void;
  onCancel(): void;
}) {
  const [kind, setKind] = useState(source?.kind ?? kinds[0] ?? "");
  const [name, setName] = useState(source?.name ?? "");
  const [cadence, setCadence] = useState(source?.cadence ?? "0 */3 * * *");
  const [values, setValues] = useState(() => configValues(source?.config ?? null));
  const [vectorJoin, setVectorJoin] = useState(source?.config?.vectorJoin !== false);
  const known = kind in CONFIG_FIELDS;
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        cadence: cadence.trim(),
        // A kind without a form keeps its config untouched.
        ...(known ? { config: buildConfig(kind, values, vectorJoin) } : {}),
      };
      return source
        ? sourcesClient().update(source.id, body)
        : sourcesClient().create({ ...body, kind });
    },
    onSuccess: onSaved,
  });
  const complete =
    name.trim() &&
    cadence.trim() &&
    (CONFIG_FIELDS[kind] ?? []).every((f) => !f.required || values[f.key]?.trim());
  return (
    <form
      className="src-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {source ? null : (
        <div className="src-field">
          <span className="rd-label">{t.fields.kind}</span>
          <Select
            label={t.fields.kind}
            value={kind}
            options={kinds.map((k) => ({ value: k, label: kindName(k) }))}
            onChange={(k) => {
              setKind(k);
              setValues({});
            }}
          />
        </div>
      )}
      <div className="src-field">
        <span className="rd-label">{t.fields.name}</span>
        <Field
          aria-label={t.fields.name}
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="src-field">
        <span className="rd-label">{t.fields.cadence}</span>
        <Field
          aria-label={t.fields.cadence}
          value={cadence}
          onChange={(e) => setCadence(e.target.value)}
        />
        <small>{t.cronHelp}</small>
      </div>
      {(CONFIG_FIELDS[kind] ?? []).map((f) => (
        <div key={f.key} className="src-field">
          <span className="rd-label">{fieldName(f.key)}</span>
          <ConfigInput
            field={f}
            value={values[f.key] ?? ""}
            onChange={(v) => setValues((all) => ({ ...all, [f.key]: v }))}
          />
          {f.type === "list" ? <small>{t.listHelp}</small> : null}
        </div>
      ))}
      {known ? (
        <CheckRow
          label={t.fields.vectorJoin}
          checked={vectorJoin}
          onChange={() => setVectorJoin((v) => !v)}
        />
      ) : null}
      {save.isError ? (
        <p className="src-error" role="alert">
          {errorText(save.error)}
        </p>
      ) : null}
      <div className="src-actions">
        <Button type="submit" disabled={!complete || save.isPending}>
          {save.isPending ? t.saving : t.save}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
