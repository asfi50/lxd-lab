const { execSync } = require('child_process');

function run(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch (err) {
    const errorMsg = err.stderr ? err.stderr.toString().trim() : err.message;
    throw new Error(errorMsg);
  }
}

function randomPassword(length = 8) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

const lxdService = {
  getAvailableImages: () => {
    try {
      const output = run('lxc image list --format json');
      const images = JSON.parse(output);
      return images.map(img => ({
        fingerprint: img.fingerprint.slice(0, 12),
        aliases: img.aliases.map(a => a.name).join(', ') || img.fingerprint.slice(0, 12),
        size: (img.size / 1024 / 1024).toFixed(0) + ' MB',
        type: img.type
      }));
    } catch (e) {
      console.error('Failed to get images', e);
      return [];
    }
  },

  launchContainer: (image, containerName, port, customUsername, customPassword, profile) => {
    const username = customUsername || 'student';
    const password = customPassword || randomPassword();
    const profileFlag = profile ? `--profile ${profile}` : '';

    // Launch container
    run(`lxc launch ${image} ${containerName} ${profileFlag}`);
    
    // Wait for container to be ready
    execSync('sleep 3');
    
    // Create user with password
    run(`lxc exec ${containerName} -- bash -c "id ${username} &>/dev/null || adduser --disabled-password --gecos '' ${username}"`);
    run(`lxc exec ${containerName} -- bash -c "echo '${username}:${password}' | chpasswd"`);
    run(`lxc exec ${containerName} -- bash -c "usermod -aG sudo ${username}"`);
    
    // Set xsession for the user
    run(`lxc exec ${containerName} -- bash -c "echo 'startxfce4' > /home/${username}/.xsession && chown ${username}:${username} /home/${username}/.xsession"`);
    
    // Add RDP proxy
    run(`lxc config device add ${containerName} rdp proxy listen=tcp:0.0.0.0:${port} connect=tcp:127.0.0.1:3389`);
    
    return { username, password };
  },

  deleteContainer: (containerName) => {
    run(`lxc delete --force ${containerName}`);
  },

  publishImage: (containerName, alias) => {
    run(`lxc publish ${containerName} --alias ${alias}`);
  },

  deleteImage: (alias) => {
    run(`lxc image delete ${alias}`);
  },

  getProfiles: () => {
    try {
      const output = run('lxc profile list --format json');
      return JSON.parse(output);
    } catch (e) {
      console.error('Failed to get profiles', e);
      return [];
    }
  },

  getProfile: (name) => {
    const output = run(`lxc profile show ${name}`);
    // return raw yaml or parse it
    return output;
  },

  createProfile: (name, description = '') => {
    run(`lxc profile create ${name}`);
    if (description) {
      run(`echo "description: ${description}" | lxc profile edit ${name}`);
    }
  },

  updateProfile: (name, configObj) => {
    // configObj is expected to be a JSON object representing the full profile
    // lxc profile edit expects YAML or JSON piped to it
    const jsonStr = JSON.stringify(configObj);
    // write to a temporary file is safer, but echo works if escaped properly.
    // However, execSync has problems with complex JSON escaping. We can write to a tmp file.
    const fs = require('fs');
    const path = require('path');
    const tmpPath = path.join(require('os').tmpdir(), `lxd-profile-${Date.now()}.json`);
    fs.writeFileSync(tmpPath, jsonStr);
    try {
      run(`cat ${tmpPath} | lxc profile edit ${name}`);
    } finally {
      fs.unlinkSync(tmpPath);
    }
  },

  deleteProfile: (name) => {
    run(`lxc profile delete ${name}`);
  }
};

module.exports = lxdService;
