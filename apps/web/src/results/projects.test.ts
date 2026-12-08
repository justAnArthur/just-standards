import { describe, expect, test } from 'bun:test'
import { OTHER_WEBSITES, type ProjectAsset, projectsOf } from './projects.ts'

const repo = (name: string): ProjectAsset => ({ id: `id-${name}`, slug: name, kind: 'repo', name, parentId: null })
const site = (host: string, parent?: string): ProjectAsset => ({
  id: `id-${host}`,
  slug: host.replaceAll('.', '-'),
  kind: 'website',
  name: host,
  parentId: parent ? `id-${parent}` : null,
})

describe('projectsOf', () => {
  test('each repo with the websites added under it', () => {
    const projects = projectsOf([
      site('www.uteg.sk', 'uteg-www'),
      repo('uteg-www'),
      site('www.camasys.com', 'camasys'),
      repo('infinity-forwarding-www'),
      repo('camasys'),
      site('www.infinityforwarding.eu', 'infinity-forwarding-www'),
    ])
    expect(projects).toEqual([
      { repo: 'camasys', name: 'camasys', assets: ['camasys', 'www-camasys-com'] },
      { repo: 'infinity-forwarding-www', name: 'infinity-forwarding-www', assets: ['infinity-forwarding-www', 'www-infinityforwarding-eu'] },
      { repo: 'uteg-www', name: 'uteg-www', assets: ['uteg-www', 'www-uteg-sk'] },
    ])
  })

  test('a repo without websites is a project of one row', () => {
    expect(projectsOf([repo('api'), repo('www'), site('www.acme.com', 'www')])).toEqual([
      { repo: 'api', name: 'api', assets: ['api'] },
      { repo: 'www', name: 'www', assets: ['www', 'www-acme-com'] },
    ])
  })

  test('websites of no repo, or of a repo not here, are one group at the end', () => {
    expect(projectsOf([site('b.example.com'), repo('www'), site('a.example.com', 'gone')])).toEqual([
      { repo: 'www', name: 'www', assets: ['www'] },
      { name: OTHER_WEBSITES, assets: ['a-example-com', 'b-example-com'] },
    ])
    expect(projectsOf([site('only.example.com')])).toEqual([{ name: OTHER_WEBSITES, assets: ['only-example-com'] }])
  })

  test('repos and a repo’s websites go by name, case and numbers read naturally', () => {
    const projects = projectsOf([repo('web10'), repo('Web2'), repo('api'), site('z.web2.sk', 'Web2'), site('A.web2.sk', 'Web2')])
    expect(projects.map(project => project.name)).toEqual(['api', 'Web2', 'web10'])
    expect(projects[1]!.assets).toEqual(['Web2', 'A-web2-sk', 'z-web2-sk'])
  })

  test('no assets, no projects', () => {
    expect(projectsOf([])).toEqual([])
  })
})
