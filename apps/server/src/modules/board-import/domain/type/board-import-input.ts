// What the user gives to start an import: a share link, or the content of an export file with the type of its source.
export type BoardImportInput = { link: string } | { sourceType: string; content: string };
