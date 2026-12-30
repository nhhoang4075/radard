/** A sentence with the address in it set in bold; the sentence itself stays one string in `strings.vi.ts`. */
import "./email-text.css";

export function EmailText({ text, email }: { text: string; email: string }) {
  const [before, ...after] = text.split(email);
  if (after.length === 0) return text;
  return (
    <>
      {before}
      <strong className="email-text">{email}</strong>
      {after.join(email)}
    </>
  );
}
