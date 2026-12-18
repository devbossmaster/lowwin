'use client';

import {LoadingSpinner} from './loading-spinner';
import {AdminPhoto} from './admin-catalog';
import {AdminLink as Link} from './admin-query';
import {Plus,Megaphone} from 'lucide-react';
import {useAdminAccess} from './admin-shell';
import {adminAuctionStatus,adminAuctionView,adminAuctionViews} from '@/lib/admin-query-policy';
import type {auctionList} from '@/modules/admin/workspace-read';
import {AdminHeading,Empty,ErrorNotice,Pagination,Status,eat,statusLabel,useAdminRead,useQueueParams} from './admin-ui';

const closingStatuses=['CLOSING','FAILED'];

export function AdminAuctionList(){
  const queue=useQueueParams(),owner=useAdminAccess().role==='OWNER';
  const rawStatus=queue.params.get('status')??'';
  const rawView=queue.params.get('view')??'';
  const view=adminAuctionView(rawView,rawStatus).id;
  const status=view==='in-progress'&&closingStatuses.includes(rawStatus)?rawStatus:'';
  const q=queue.params.get('q')??'';
  const category=queue.params.get('category')??'';
  const apiStatus=adminAuctionStatus(rawView,rawStatus);
  const query=useAdminRead<Awaited<ReturnType<typeof auctionList>>>(`auctions?${new URLSearchParams({status:apiStatus,q,category,page:String(queue.page)})}`);

  return <>
    <AdminHeading title="Auctions" description="Prepare items, follow participation, and review completed outcomes." refresh={query.reload}>
      <Link className="admin-button" href="/admin/auctions/new"><Plus size={18}/>Create auction</Link>
    </AdminHeading>
    <nav className="admin-local-tabs" aria-label="Auction views">
      {adminAuctionViews.map(item=><button key={item.id} type="button" aria-current={view===item.id?'page':undefined} onClick={()=>queue.set({view:item.id==='in-progress'?'':item.id,status:'',page:'1'})}>{item.label}</button>)}
    </nav>
    <form className="admin-queue-filter" onSubmit={event=>{event.preventDefault();queue.set({q:String(new FormData(event.currentTarget).get('q')),page:'1'})}}>
      <label>Find an auction<input name="q" defaultValue={q} key={q} placeholder="Product title or auction code"/></label>
      <label>Category<select value={category} onChange={event=>queue.set({category:event.target.value,page:'1'})}><option value="">All categories</option>{query.data?.categories.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {view==='in-progress'&&<label>Status<select value={status} onChange={event=>queue.set({status:event.target.value,page:'1'})}><option value="">All in progress</option>{closingStatuses.map(item=><option value={item} key={item}>{item==='FAILED'?'Closing needs attention':statusLabel(item)}</option>)}</select></label>}
      <button>Search</button>
      <button type="button" className="secondary" onClick={()=>queue.set({q:'',status:'',category:'',page:'1'})}>Reset filters</button>
    </form>
    <ErrorNotice error={query.error} retry={query.reload}/>
    {query.loading&&!query.data&&<div className="admin-loading"><LoadingSpinner label="Loading auctions…"/></div>}
    {query.data&&<>
      <p className="admin-snapshot">Soonest ending first · Status checked {eat(query.data.serverNow)} · counts include labelled DEMO inventory</p>
      <div className="admin-table-wrap admin-auction-table" role="region" aria-label="Auction list" tabIndex={0}><table><thead><tr><th>Item / auction</th><th>Status</th><th>Participants</th><th>Accepted bids</th><th>Schedule</th><th>Action</th></tr></thead><tbody>
        {query.data.items.map(item=><tr key={item.id}>
          <td><div className="admin-item"><AdminPhoto src={item.product?.images[0]?.path}/><div><strong>{item.product?.title??'Untitled draft'}</strong><small>{item.code}{item.isDemo?' · DEMO':''}</small></div></div></td>
          <td><Status value={item.displayStatus}/>{item.closeErrorCode&&item.displayStatus==='CLOSING'&&<small>Closing needs investigation</small>}</td>
          <td>{item.displayStatus==='UPCOMING'?'—':<>{item.participants} people{item.terms&&item.participants<item.terms.minParticipants&&<small>Below {item.terms.minParticipants}-person minimum</small>}</>}</td>
          <td>{item.displayStatus==='UPCOMING'?'—':item.acceptedBids}</td>
          <td><small>Starts {eat(item.startsAt)}</small><small>Ends {eat(item.endsAt)}</small></td>
          <td><Link href={`/admin/auctions/${item.id}`}>{item.displayStatus==='DRAFT'?'Edit draft':['COMPLETED','CANCELLED'].includes(item.displayStatus)?'View result':'Open auction'} →</Link>{owner&&['LIVE','UPCOMING'].includes(item.displayStatus)&&!item.isDemo&&<Link className="admin-auction-broadcast-link" href={`/admin/notifications?auction=${item.id}`}><Megaphone size={16}/>Broadcast</Link>}</td>
        </tr>)}
      </tbody></table>{!query.data.items.length&&<Empty title={`No ${view.replace('-', ' ')} auctions`}>Adjust the filters or choose another tab.</Empty>}</div>
      <Pagination page={query.data.page} total={query.data.total} totalPages={query.data.totalPages} onPage={page=>queue.set({page:String(page)})}/>
    </>}
  </>;
}
