import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { Plus } from "lucide-react";
import { Form, NameField } from "../../components/Form";
import { Button, Modal } from "../../components/ui";
import { unwrap, type Client } from "../../lib/supabase";
import type { Context } from "../workspace";
import type { Profile, Workspace, Member } from "../workspace/data";

export function Avatar({
  client,
  profile,
}: {
  client: Client;
  profile: Profile;
}) {
  const path = profile.avatar_path;
  // Every upload gets a new path, so one download per session is enough.
  const image = useQuery({
    queryKey: ["avatar", path],
    enabled: !!path,
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () =>
      URL.createObjectURL(
        unwrap(await client.storage.from("avatars").download(path!)),
      ),
  });
  return (
    <span
      className="avatar overflow-hidden"
      style={{ background: "#dedbff" }}
      title={profile.display_name}
    >
      {image.data ? (
        <img alt="" src={image.data} className="size-full object-cover" />
      ) : (
        profile.display_name
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0].toUpperCase())
      )}
    </span>
  );
}

export function EditProfile({
  client,
  user,
  profile,
  close,
  refresh,
}: Context & { close: () => void; refresh: () => Promise<void> }) {
  const cache = useQueryClient();
  return (
    <Modal title="Edit profile" close={close}>
      <div className="mb-4 flex items-center gap-3">
        <Avatar client={client} profile={profile} />
        {user.email}
      </div>
      <Form
        label="Save profile"
        submit={async (form) => {
          const file = form.get("avatar") as File;
          const bucket = client.storage.from("avatars");
          let path = profile.avatar_path;
          if (file.size) {
            const extension = (
              {
                "image/png": "png",
                "image/jpeg": "jpg",
                "image/webp": "webp",
              } as Record<string, string>
            )[file.type];
            if (!extension || file.size > 2097152)
              throw new Error("Choose a PNG, JPEG or WebP image up to 2 MB.");
            path = user.id + "/" + crypto.randomUUID() + "." + extension;
            unwrap(await bucket.upload(path, file, { contentType: file.type }));
          }
          const result = await client
            .from("profiles")
            .update({
              display_name: String(form.get("name")).trim(),
              avatar_path: path,
            })
            .eq("id", user.id)
            .select("id")
            .single();
          if (result.error) {
            if (path && path !== profile.avatar_path)
              await bucket.remove([path]);
            throw new Error(result.error.message);
          }
          if (profile.avatar_path && path !== profile.avatar_path)
            await bucket.remove([profile.avatar_path]);
          await Promise.all([
            refresh(),
            cache.invalidateQueries({ queryKey: ["account", user.id] }),
          ]);
          close();
        }}
      >
        <NameField label="Display name" value={profile.display_name} />
        <label>
          Avatar
          <input
            type="file"
            name="avatar"
            accept="image/png,image/jpeg,image/webp"
            className="mt-1"
          />
          <span className="text-xs text-muted">
            PNG, JPEG or WebP · Up to 2 MB
          </span>
        </label>
      </Form>
    </Modal>
  );
}

export function Team({
  client,
  selected,
  data,
  refresh,
}: Context & { data: Workspace; refresh: () => Promise<void> }) {
  const [panel, setPanel] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const close = () => {
    setPanel(null);
    setLink("");
    setCopied(false);
  };
  const owner = selected.role === "owner";
  const manager = selected.role !== "member";
  const member = data.members.find((m) => m.user_id === panel);
  const invite = data.invitations.find((i) => i.id === panel);
  const canManage = (m: Member) =>
    m.role !== "owner" && (owner || (manager && m.role === "member"));
  const w = selected.workspace_id;
  return (
    <>
      <section>
        <div className="heading">
          <h2>
            {selected.workspaces?.name} ·{" "}
            {data.members.filter((m) => m.active).length} active
          </h2>
          {manager && (
            <Button variant="primary" onClick={() => setPanel("invite")}>
              <Plus />
              Invite member
            </Button>
          )}
        </div>
        <div className="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Status</th>
                <th>Tasks completed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.user_id}>
                  <td>
                    <Link
                      className="flex items-center gap-3 font-medium hover:text-accent"
                      to={"/team/" + m.user_id}
                    >
                      <Avatar client={client} profile={m.profiles} />
                      {m.profiles.display_name}
                    </Link>
                  </td>
                  <td className="capitalize">{m.role}</td>
                  <td>
                    <span className={m.active ? "status" : "text-muted"}>
                      {m.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>
                    {
                      data.tasks.filter(
                        (t) => t.assignee_id === m.user_id && t.done,
                      ).length
                    }
                  </td>
                  <td>
                    {canManage(m) && (
                      <Button onClick={() => setPanel(m.user_id)}>
                        Manage
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {data.invitations.length > 0 && (
        <section>
          <div className="heading">
            <h2>Pending invitations</h2>
          </div>
          {data.invitations.map((i) => (
            <div className="row flex-wrap" key={i.id}>
              <span>{i.email}</span>
              <span className="capitalize text-muted">{i.role}</span>
              <span className="ml-auto text-muted">
                Expires {new Date(i.expires_at).toLocaleDateString()}
              </span>
              {(owner || i.role === "member") && (
                <Button onClick={() => setPanel(i.id)}>Revoke</Button>
              )}
            </div>
          ))}
        </section>
      )}
      {panel === "invite" && (
        <Modal title="Invite member" close={close}>
          {link ? (
            <>
              <p className="mb-3">
                Share this link privately with the invited person. It expires in
                7 days and works once.
              </p>
              <input
                aria-label="Invitation link"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <Button
                className="mt-4"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } catch {
                    document
                      .querySelector<HTMLInputElement>(
                        '[aria-label="Invitation link"]',
                      )
                      ?.select();
                  }
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </Button>
            </>
          ) : (
            <Form
              label="Generate link"
              submit={async (form) => {
                const token = unwrap(
                  await client.rpc("create_invitation", {
                    w,
                    recipient: form.get("email"),
                    invite_role: form.get("role"),
                  }),
                );
                setLink(location.origin + "/invite#token=" + token);
                await refresh();
              }}
            >
              <label>
                Email
                <input type="email" name="email" required maxLength={254} />
              </label>
              <label>
                Role
                <select name="role" className="w-full">
                  <option value="member">Member</option>
                  {owner && <option value="admin">Admin</option>}
                </select>
              </label>
            </Form>
          )}
        </Modal>
      )}
      {member && canManage(member) && (
        <Modal title="Manage member" close={close}>
          <h2 className="mb-4">{member.profiles.display_name}</h2>
          <Form
            label="Save changes"
            submit={async (form) => {
              unwrap(
                await client.rpc("manage_member", {
                  w,
                  person: member.user_id,
                  new_role: form.get("role"),
                  enabled: form.get("active") === "yes",
                }),
              );
              await refresh();
              close();
            }}
          >
            <label>
              Role
              <select name="role" className="w-full" defaultValue={member.role}>
                <option value="member">Member</option>
                {owner && <option value="admin">Admin</option>}
              </select>
            </label>
            <label>
              Status
              <select
                name="active"
                className="w-full"
                defaultValue={member.active ? "yes" : "no"}
              >
                <option value="yes">Active</option>
                <option value="no">Inactive</option>
              </select>
            </label>
            <p className="text-muted">
              Inactive members lose workspace access. Their assigned tasks are
              retained.
            </p>
          </Form>
        </Modal>
      )}
      {invite && (
        <Modal title="Revoke invitation" close={close}>
          <p className="mb-4">
            Disable the invitation link for {invite.email}?
          </p>
          <Form
            label="Revoke link"
            submit={async () => {
              unwrap(
                await client.rpc("revoke_invitation", { invite_id: invite.id }),
              );
              await refresh();
              close();
            }}
          />
        </Modal>
      )}
    </>
  );
}
