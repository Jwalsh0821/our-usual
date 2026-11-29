"""Prepare two private gift codes and their enrollment SQL for a fresh project."""
import hashlib
import os
from pathlib import Path
import secrets


def prepare(slot, name):
    alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
    password = "".join(secrets.choice(alphabet) for _ in range(20))
    email = f"gift-{secrets.token_hex(12)}@example.invalid"
    grouped = "-".join(password[i:i + 4] for i in range(0, len(password), 4))
    lookup = hashlib.sha256(("our-usual:gift-login:v1:" + password).encode()).hexdigest()
    escaped_name = name.replace("'", "''")
    user = f"(select id from auth.users where email = '{email}' and email_confirmed_at is not null)"
    return (
        f"{name}\nAccount email: {email}\nAuth password: {password}\nGift code: {grouped}",
        f"""insert into public.approved_members (user_id, role, name)
values ({user}, '{slot}', '{escaped_name}') on conflict (user_id) do nothing;
insert into usual_private.gift_logins (user_id, lookup_hash)
values ((select user_id from public.approved_members where user_id = {user} and role = '{slot}'), '{lookup}')
on conflict (lookup_hash) do nothing;"""
    )


def main():
    private = Path(__file__).resolve().parents[1] / "private"
    target = private / "new-gift-codes.txt"
    if target.exists():
        raise SystemExit(f"Your setup sheet already exists at {target}.")
    accounts = []
    for role, label in (("runner", "Your display name"), ("writer", "Recipient’s display name")):
        name = input(label + ": ").strip()
        if not name.isprintable() or not 1 <= len(name) <= 60:
            raise SystemExit("Enter a display name of 1–60 printable characters.")
        accounts.append(prepare(role, name))
    instructions = "\n\n".join(account for account, _ in accounts)
    enrollment = "\n\n".join(sql for _, sql in accounts)
    sheet = (
        "Our Usual · Private setup sheet\n\n"
        "Create both users in Supabase Auth with these account emails and ungrouped Auth passwords. "
        "Enable Auto confirm user for each. Give each person only their own Gift code.\n\n"
        + instructions + "\n\nPaste the following SQL into this project's SQL Editor and run it.\n\n"
        + "begin;\nset local standard_conforming_strings = on;\n" + enrollment + "\ncommit;\n"
    )
    os.umask(0o077)
    private.mkdir(mode=0o700, exist_ok=True)
    with target.open("x", encoding="utf-8") as output:
        output.write(sheet)
    print(f"Your private setup sheet is at {target}")


if __name__ == "__main__":
    main()
