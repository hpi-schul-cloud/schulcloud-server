const SUBDOMAIN_PREFIX = '*.';

// Labels are not empty and the last label starts with a letter. Thus IP addresses, empty labels and a dot at the end
// do not match.
const HOST_NAME_PATTERN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$/;

export const isHostName = (host: string): boolean => {
	const result = HOST_NAME_PATTERN.test(host);

	return result;
};

// An entry of a host list is a host name, or "*." plus a domain for all its subdomains.
export const isHostEntry = (entry: string): boolean => {
	const host = entry.startsWith(SUBDOMAIN_PREFIX) ? entry.slice(SUBDOMAIN_PREFIX.length) : entry;
	const result = isHostName(host);

	return result;
};

export const isHostInEntry = (host: string, entry: string): boolean => {
	if (entry.startsWith(SUBDOMAIN_PREFIX)) {
		// The dot stays in the suffix, so that the domain itself and a host that only ends with its name do not match.
		const domainSuffix = entry.slice(SUBDOMAIN_PREFIX.length - 1);
		const isSubdomain = host.endsWith(domainSuffix);

		return isSubdomain;
	}

	const isSameHost = host === entry;

	return isSameHost;
};
