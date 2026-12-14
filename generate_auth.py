#!/usr/bin/env python3
import argparse
import getpass
import json
import os
import hashlib
import base64

def generate_hash(password: str) -> str:
    """Generate a password hash. Using hashlib/pbkdf2_hmac for a secure, stdlib-only hash."""
    # Salt and hash using PBKDF2 with SHA256
    salt = os.urandom(16)
    iterations = 100_000
    pwd_hash = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, iterations)
    
    # Store as a formatted string: pbkdf2_sha256$<iterations>$<salt_b64>$<hash_b64>
    salt_b64 = base64.b64encode(salt).decode('utf-8')
    hash_b64 = base64.b64encode(pwd_hash).decode('utf-8')
    return f"pbkdf2_sha256${iterations}${salt_b64}${hash_b64}"

def verify_hash(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored hash."""
    try:
        parts = stored_hash.split('$')
        if len(parts) != 4 or parts[0] != 'pbkdf2_sha256':
            return False
        iterations = int(parts[1])
        salt = base64.b64decode(parts[2].encode('utf-8'))
        expected_hash = base64.b64decode(parts[3].encode('utf-8'))
        
        pwd_hash = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, iterations)
        return pwd_hash == expected_hash
    except Exception:
        return False

def main():
    parser = argparse.ArgumentParser(description="Generate a user authentication JSON file with a hashed password.")
    parser.add_argument("-u", "--username", default="admin", help="Username for the user (default: admin)")
    parser.add_argument("-o", "--output", default="users.json", help="Output JSON file path (default: users.json)")
    args = parser.parse_args()

    print(f"Generating credentials for username: '{args.username}'")
    password = getpass.getpass("Enter password: ")
    confirm_password = getpass.getpass("Confirm password: ")

    if password != confirm_password:
        print("Error: Passwords do not match.")
        return

    hashed = generate_hash(password)

    data = {
        "username": args.username,
        "password_hash": hashed
    }

    with open(args.output, "w") as f:
        json.dump(data, f, indent=2)

    print(f"\nSuccessfully wrote credentials to {args.output}!")
    print(f"You can now use this file in your backend server.")

if __name__ == "__main__":
    main()
