#!/bin/bash
# One-shot ECS fix (run as root): sshd also on 443, clean Chrome restart.
grep -q '^Port 22' /etc/ssh/sshd_config || echo 'Port 22' >> /etc/ssh/sshd_config
grep -q '^Port 443' /etc/ssh/sshd_config || echo 'Port 443' >> /etc/ssh/sshd_config
sshd -t && (systemctl restart ssh || systemctl restart sshd)
ufw allow 443/tcp >/dev/null 2>&1 || true
systemctl stop muse-chrome
rm -rf '/opt/muse-browser/profile/Default/Sessions' '/opt/muse-browser/profile/Default/Current Session' '/opt/muse-browser/profile/Default/Current Tabs' '/opt/muse-browser/profile/Default/Last Session' '/opt/muse-browser/profile/Default/Last Tabs'
systemctl start muse-chrome
sleep 3
systemctl is-active muse-chrome xvfb
ss -tlnp | grep -E ':(22|443) '
echo FIX-DONE
