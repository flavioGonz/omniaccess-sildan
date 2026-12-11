#!/usr/bin/env python3
"""Corre en el CT de OmniAccess SST (o en el nodo, con CT=host) el script que llega por la entrada.

    export PXP=<clave de root del nodo>      # nunca en un archivo versionado
    PXT=60 python3 h.py < comandos.sh        # PXT = tope en segundos del comando
    CT=host python3 h.py < comandos.sh       # en el nodo Proxmox en vez de en el CT 106

El script viaja en base64 para no pelear con las comillas. El CT no expone SSH: se entra por el
nodo con `pct exec`.
"""
import base64, os, sys
import paramiko

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(os.environ.get("PXH", "172.16.1.101"), username="root", password=os.environ["PXP"], timeout=15)
b64 = base64.b64encode(sys.stdin.read().encode()).decode()
ct = os.environ.get("CT", "106")
cmd = f"echo {b64} | base64 -d | bash" if ct == "host" else f"pct exec {ct} -- bash -lc 'echo {b64} | base64 -d | bash'"
_, o, e = c.exec_command(cmd, timeout=int(os.environ.get("PXT", "150")))
sys.stdout.write(o.read().decode(errors="replace"))
sys.stderr.write(e.read().decode(errors="replace")[-1500:])
