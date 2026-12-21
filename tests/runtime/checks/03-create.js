// The field creates notes; the keyboard goes from the field to the note and back.
errors();
await clear();
await search("Note à écrire");
check("an unknown title offers a new note", x.selectedID == null && !x.hint.hidden);
key("Enter");
await until(() => byTitle("Note à écrire") && x.editorFocused(), 8000);
let created = byTitle("Note à écrire");
check("Enter creates the note and puts the caret in it", !!created && x.editorFocused());
same("its first line is the text typed", created && Zotero.Items.get(created.id).getNoteTitle(), "Note à écrire");
typeKeys(" suite");
await until(() => /suite/.test(html(created.id)), 4000);
check("typing in the note is saved", /suite/.test(html(created.id)), html(created.id));
key("Escape");
await sleep(150);
check("Escape comes back to the field", doc.activeElement === x.input);
key("Escape");
await sleep(150);
same("a second Escape clears the search", [x.input.value, x.results.length], ["", x.store.notes.size]);
await search("#lecture Marées du soir");
key("Enter");
await until(() => byTitle("Marées du soir") && x.editorFocused(), 8000);
let tagged = byTitle("Marées du soir");
same("filters are not part of the title, and a tag named in full is given to the note",
  tagged && [tagged.title, Zotero.Items.get(tagged.id).getTags().map(tag => tag.tag)], ["Marées du soir", ["lecture"]]);
key("l", { meta: true });
await sleep(150);
check("the shortcut of the field works from the note", doc.activeElement === x.input);
// Trash, with the confirmation answered yes.
await clear();
x.select(tagged.id, { now: true });
x.confirm = () => true;
await x.trashSelected();
delete x.confirm;
await until(() => !byTitle("Marées du soir"), 4000);
check("a note put in the trash leaves the list", !byTitle("Marées du soir") && Zotero.Items.get(tagged.id).deleted);
same("no error was logged", errors(), []);
return results;
