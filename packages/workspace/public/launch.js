const root = document.getElementById("workspace");
const heading = document.createElement("h1");
heading.textContent = "GameKits Workspace";
root.append(heading);
try {
  const response = await fetch("/api/launch", { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to open this workspace.");
  const workspace = await response.json();
  heading.textContent = workspace.manifest.name;
  const description = document.createElement("p");
  description.textContent =
    "Open an editor below. Every editor connects to this same content directory.";
  root.append(description);
  const links = document.createElement("nav");
  for (const link of workspace.links) {
    const anchor = document.createElement("a");
    anchor.href = link.href;
    anchor.textContent = link.name;
    links.append(anchor);
  }
  root.append(links);
  const button = document.createElement("button");
  button.textContent = "Copy workspace connection";
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(workspace.connectionUrl);
      button.textContent = "Connection copied";
    } catch {
      button.textContent = "Select and copy the connection below";
      const input = document.createElement("input");
      input.value = workspace.connectionUrl;
      input.readOnly = true;
      input.setAttribute("aria-label", "Workspace connection");
      root.append(input);
      input.select();
    }
  });
  root.append(button);
} catch (error) {
  const message = document.createElement("p");
  message.textContent = error.message;
  root.append(message);
}
