# LXD Lab — Bulk Container Provisioning with XFCE & xRDP

Provision ephemeral LXD containers with a full XFCE4 desktop environment, accessible via any RDP client. Each container gets a unique user, password, and port — and is automatically deleted after a configurable duration.

<img width="2900" height="1376" alt="image" src="https://github.com/user-attachments/assets/4c198c61-f7ab-4c4f-b9d0-b0346602a625" />
<img width="2900" height="1376" alt="image" src="https://github.com/user-attachments/assets/6ac75514-eabc-4a85-b72c-e7059c6f67e0" />
<img width="1656" height="946" alt="image" src="https://github.com/user-attachments/assets/848ddfbf-c113-4aa3-8c85-e7c8159d04fe" />


## How It Works

1. **LXD** runs on the host, managing lightweight system containers.
2. Each container has **XFCE4** desktop + **xrdp** installed.
3. A **proxy device** maps each container's internal RDP port (3389) to a unique public port on the host.
4. Containers are **auto-deleted** via `at` scheduler after the lab duration expires.
5. A **web dashboard** (port 8080) lets you provision, monitor, and clean up containers.

---

## Prerequisites

- Clean Ubuntu 22.04 / 24.04 VPS (Hetzner or similar)
- Root access
- Node.js 18+ installed
- Ports **8080**, **8443**, and **3389–3500** open on firewall

---

## Setup Guide

### 1. Install LXD

```bash
sudo snap install lxd
sudo usermod -aG lxd $USER
newgrp lxd
```

### 2. Initialize LXD

```bash
lxd init
```

Answer the prompts:

| Prompt | Answer |
|--------|--------|
| Clustering | no |
| New storage pool | yes |
| Pool name | default |
| Storage backend | zfs |
| Create new ZFS pool | yes |
| Use existing block device | no |
| Size in GiB | default |
| MAAS server | no |
| Local network bridge | yes |
| Bridge name | lxdbr0 |
| IPv4 | auto |
| IPv6 | auto or none |
| Available over network | **yes** |
| Address to bind | Enter (all) |
| Port | 8443 |
| Auto-update images | yes |
| Print YAML preseed | no |

Then bind the HTTPS address and generate a trust token for the LXD Web UI:

```bash
lxc config set core.https_address :8443
lxc config trust add --name admin
```

Copy the token — you'll need it to log into the LXD Web UI.

### 3. Access LXD Web UI (Optional)

Open `https://<your-vps-ip>:8443` in **Chrome or Safari**.

- Accept the self-signed certificate warning
- Install the browser certificate (save to **Login** keychain on Mac, then trust it in Keychain Access)
- Paste the trust token when prompted

### 4. Create Base Container

Via CLI:

```bash
lxc launch ubuntu:24.04 base-desktop
```

Or in LXD Web UI → **Instances** → **Create instance**:
- Name: `base-desktop`
- Image: **Ubuntu 24.04** (from `ubuntu:` source, type: Container)
- Click **Create and start**

### 5. Install Desktop & RDP Inside Container

```bash
lxc exec base-desktop -- apt update
lxc exec base-desktop -- apt install -y xfce4 xfce4-goodies xrdp
lxc exec base-desktop -- systemctl enable --now xrdp
```

### 6. Create a Test User (Optional)

```bash
lxc exec base-desktop -- adduser labuser
lxc exec base-desktop -- usermod -aG sudo labuser
lxc exec base-desktop -- bash -c "echo 'startxfce4' > /home/labuser/.xsession && chown labuser:labuser /home/labuser/.xsession"
lxc exec base-desktop -- systemctl restart xrdp
```

### 7. Publish Base Image

```bash
lxc stop base-desktop
lxc publish base-desktop --alias cpp-lab-base
lxc start base-desktop
```

Verify:

```bash
lxc image list
```

### 8. Open Firewall Ports

```bash
ufw allow 8443/tcp       # LXD Web UI
ufw allow 8080/tcp       # Lab Admin UI
ufw allow 3389:3500/tcp  # RDP ports for containers
```

### 9. Install `at` (for auto-delete)

```bash
apt install -y at
```

### 10. Clone & Run the Lab Admin Server

```bash
git clone https://github.com/asfi50/lxd-lab.git /root/lab
cd /root/lab
npm install
```

Edit `server.js` and change the admin password:

```js
const ADMIN_PASSWORD = 'your-secure-password';
```

### 11. Run with PM2

```bash
npm install -g pm2
pm2 start server.js --name lab-admin
pm2 save
pm2 startup
# Run the command that pm2 startup outputs
```

Access the admin UI at **http://<your-vps-ip>:8080**

---

## Usage

### Provision a Lab (Web UI)

Visit **http://<your-vps-ip>:8080** and log in.

| Field       | Description                          |
|-------------|--------------------------------------|
| Base Image  | LXD image alias (e.g. `cpp-lab-base`) |
| Lab Name    | Label for the lab session            |
| Students    | Number of containers to create       |
| Duration    | Hours before auto-deletion           |

### Provision a Lab (CLI)

```bash
node provision.js provision --image cpp-lab-base --lab cpp --students 5 --duration 2
```

### List Active Sessions

```bash
node provision.js list
```

### Delete a Session

```bash
node provision.js delete --name cpp-1234567-1
```

### Cleanup Expired Sessions

```bash
node provision.js cleanup
```

---

## Student Connection

Students connect via any RDP client (Microsoft Remote Desktop recommended):

- **Host:** `<vps-ip>:<port>`
- **Username/Password:** provided by the admin UI after provisioning

---

## Notes

- Each container uses ~2–3 GB storage
- Ports are auto-assigned starting from 3389
- Sessions auto-delete after the specified duration via `at`
- Base images can be created for different lab types (cpp, networking, etc.)
- VMs are not supported unless the VPS has KVM (`/dev/kvm`)

## Project Structure

```
├── server.js         # Express web server & API
├── provision.js      # CLI tool for provisioning
├── package.json
├── public/
│   ├── index.html    # Admin dashboard
│   └── login.html    # Auth page
└── readme.md
```

## Security

- Change the admin password in `server.js` (`ADMIN_PASSWORD`).
- The dashboard does **not** use HTTPS — use a reverse proxy (nginx, Caddy) for production.
- Container passwords are randomly generated and stored in `sessions.json`.
