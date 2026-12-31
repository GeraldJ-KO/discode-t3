import * as Schema from "effect/Schema";
import { useLocalStorage } from "../hooks/useLocalStorage";

const Groups = Schema.Record(Schema.String, Schema.Literals(["personal", "work", "local"]));

export function useDirectoryGroups() {
  return useLocalStorage("discode.directoryGroups.v1", {} as typeof Groups.Type, Groups);
}
